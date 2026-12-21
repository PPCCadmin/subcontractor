// server/store.js
// -----------------------------------------------------------------------------
// Saved subcontractor edits. Each edited or newly created subcontractor is
// stored as one JSON document keyed by its id; the original seed data in
// subcontractors.json is never modified.
//
// The documents live in a dataset folder (DATASET below). When the whole list
// is replaced, the folder name changes: the new list starts clean and the
// previous documents stay where they were as a backup (listArchive).
//
//   AZURE_STORAGE_CONNECTION_STRING set -> Azure Blob Storage (production)
//   DATA_DIR set                        -> JSON files in that folder (local dev,
//                                          or an Azure Files mount)
//   neither                             -> saving disabled, app is read-only
// -----------------------------------------------------------------------------

import fs from 'node:fs/promises'
import path from 'node:path'
import { BlobServiceClient } from '@azure/storage-blob'

export class ConflictError extends Error {}

// Current list: the vetted list loaded on 2026-12-21.
const DATASET = 'subs-2026-12'
// The list before that. Never written to any more, only read for the backup.
const ARCHIVE = 'subs'

const blobName = id => `${DATASET}/${encodeURIComponent(id)}.json`
const settingsName = name => `settings/${name}.json`

async function mapLimit(items, limit, fn) {
  const results = []
  let next = 0
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++
      results[index] = await fn(items[index])
    }
  })
  await Promise.all(workers)
  return results
}

function blobStore(connectionString, containerName) {
  const container = BlobServiceClient.fromConnectionString(connectionString).getContainerClient(containerName)
  let ready = null
  const init = () => (ready ||= container.createIfNotExists())

  const read = async name => {
    const blob = container.getBlockBlobClient(name)
    try {
      const buffer = await blob.downloadToBuffer()
      const props = await blob.getProperties()
      return { sub: JSON.parse(buffer.toString('utf8')), etag: props.etag }
    } catch (error) {
      if (error.statusCode === 404) return null
      throw error
    }
  }

  return {
    kind: 'azure-blob',
    list: () => listFolder(DATASET),
    listArchive: () => listFolder(ARCHIVE),
    async get(id) {
      await init()
      return read(blobName(id))
    },
    // etag: undefined = overwrite, null = must not exist yet, string = must match
    async put(id, sub, etag) {
      await init()
      await write(blobName(id), sub, etag)
    },
    // Settings documents (e.g. the access list), stored apart from subcontractors.
    async getDoc(name) {
      await init()
      const doc = await read(settingsName(name))
      return doc && { value: doc.sub, etag: doc.etag }
    },
    async putDoc(name, value, etag) {
      await init()
      await write(settingsName(name), value, etag)
    },
  }

  async function listFolder(folder) {
    await init()
    const names = []
    for await (const item of container.listBlobsFlat({ prefix: `${folder}/` })) names.push(item.name)
    const docs = await mapLimit(names, 16, read)
    return docs.filter(Boolean).map(doc => doc.sub)
  }

  async function write(name, value, etag) {
    const conditions = etag === null ? { ifNoneMatch: '*' } : etag ? { ifMatch: etag } : undefined
    const body = JSON.stringify(value)
    try {
      await container.getBlockBlobClient(name).upload(body, Buffer.byteLength(body), {
        blobHTTPHeaders: { blobContentType: 'application/json' },
        conditions,
      })
    } catch (error) {
      if (error.statusCode === 412 || error.statusCode === 409) throw new ConflictError('Changed by someone else')
      throw error
    }
  }
}

function fileStore(dir) {
  // The previous list's documents sit directly in `dir`.
  const subsDir = path.join(dir, DATASET)
  const file = id => path.join(subsDir, `${encodeURIComponent(id)}.json`)
  const settingsFile = name => path.join(dir, 'settings', `${name}.json`)
  const read = async target => {
    try {
      const text = await fs.readFile(target, 'utf8')
      return { sub: JSON.parse(text), etag: String((await fs.stat(target)).mtimeMs) }
    } catch (error) {
      if (error.code === 'ENOENT') return null
      throw error
    }
  }

  return {
    kind: 'files',
    list: () => listFolder(subsDir),
    listArchive: () => listFolder(dir),
    async get(id) {
      return read(file(id))
    },
    async put(id, sub, etag) {
      await write(file(id), sub, etag)
    },
    async getDoc(name) {
      const doc = await read(settingsFile(name))
      return doc && { value: doc.sub, etag: doc.etag }
    },
    async putDoc(name, value, etag) {
      await write(settingsFile(name), value, etag)
    },
  }

  async function listFolder(folder) {
    await fs.mkdir(folder, { recursive: true })
    const names = (await fs.readdir(folder)).filter(name => name.endsWith('.json'))
    const docs = await Promise.all(names.map(name => read(path.join(folder, name))))
    return docs.filter(Boolean).map(doc => doc.sub)
  }

  async function write(target, value, etag) {
    await fs.mkdir(path.dirname(target), { recursive: true })
    if (etag !== undefined) {
      const current = await read(target)
      if ((etag === null && current) || (etag && current?.etag !== etag)) throw new ConflictError('Changed by someone else')
    }
    await fs.writeFile(target, JSON.stringify(value))
  }
}

// Plain-language reason storage can't be used, shown to admins in the app.
// Never includes the connection string itself.
export function describeStorageError(error) {
  const code = error?.code || error?.details?.errorCode || ''
  if (error?.statusCode === 403 || code === 'AuthenticationFailed') {
    return 'the storage account rejected the key. Copy the Connection string again from the storage account > Access keys and update the storage-conn secret.'
  }
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') {
    return 'the storage account named in the connection string could not be found. Check the AccountName in the connection string.'
  }
  if (code === 'ECONNREFUSED' || code === 'ETIMEDOUT' || error?.name === 'AbortError') {
    return 'the server could not reach the storage account. Check its Networking settings allow access.'
  }
  return `storage returned an error (${code || error?.statusCode || error?.message || 'unknown'}).`
}

// Opens and checks storage. Never throws: a bad setting leaves the app running
// read-only with `problem` explaining why, instead of crashing the site.
export async function openStore() {
  const connectionString = (process.env.AZURE_STORAGE_CONNECTION_STRING || '').trim()
  let store = null
  try {
    if (connectionString) store = blobStore(connectionString, process.env.STORAGE_CONTAINER || 'subcontractors')
    else if (process.env.DATA_DIR) store = fileStore(path.resolve(process.env.DATA_DIR))
    else return { store: null, problem: null }
  } catch {
    return {
      store: null,
      problem: 'the storage connection string is not valid. It should be the full Connection string (starting "DefaultEndpointsProtocol=https;AccountName=") from the storage account > Access keys, not the subscription ID or the key alone.',
    }
  }

  try {
    await store.list()
    return { store, problem: null }
  } catch (error) {
    console.error('Storage check failed:', error?.code || error?.statusCode || error?.message)
    return { store: null, problem: describeStorageError(error) }
  }
}
