'use strict';

const crypto = require('node:crypto');
const path = require('node:path');
const { del, put } = require('@vercel/blob');

const BLOB_HOST_SUFFIX = '.public.blob.vercel-storage.com';
const UPLOAD_CONCURRENCY = 4;

async function uploadBlobFile(file, directory, uploadedBlobUrls) {
  if (!file || !Buffer.isBuffer(file.buffer) ||
      typeof file.mimetype !== 'string' ||
      typeof file.originalname !== 'string') {
    throw new TypeError('An in-memory upload with a MIME type and filename is required.');
  } else if (typeof directory !== 'string' || !/^[a-z0-9/-]+$/.test(directory)) {
    throw new TypeError('Blob upload directory must be a fixed path segment.');
  }

  const extension = path.extname(file.originalname).toLowerCase();
  const blob = await put(
    `${directory}/${crypto.randomUUID()}${extension}`,
    file.buffer,
    { access: 'public', contentType: file.mimetype }
  );
  uploadedBlobUrls.push(blob.url);
  return {
    url: blob.url,
    contentType: file.mimetype
  };
}

async function uploadBlobFiles(files, directory, uploadedBlobUrls) {
  if (!Array.isArray(files)) {
    throw new TypeError('Blob uploads must be supplied as an array of files.');
  }

  const uploaded = [];
  for (let offset = 0; offset < files.length; offset += UPLOAD_CONCURRENCY) {
    const batch = files.slice(offset, offset + UPLOAD_CONCURRENCY);
    const results = await Promise.allSettled(
      batch.map((file) => uploadBlobFile(file, directory, uploadedBlobUrls))
    );
    const failedResult = results.find((result) => result.status === 'rejected');
    if (failedResult) {
      throw failedResult.reason;
    }
    uploaded.push(...results.map((result) => result.value));
  }
  return uploaded;
}

async function discardUploadedBlobs(blobUrls) {
  for (const blobUrl of blobUrls) {
    try {
      await del(blobUrl);
    } catch (error) {
      console.error('Could not remove an unreferenced Blob upload.', error);
    }
  }
}

async function removeStoredBlob(blobUrl) {
  if (typeof blobUrl !== 'string') {
    return;
  }

  let url;
  try {
    url = new URL(blobUrl);
  } catch {
    return;
  }
  if (url.protocol !== 'https:' || !url.hostname.endsWith(BLOB_HOST_SUFFIX)) {
    return;
  }

  try {
    await del(blobUrl);
  } catch (error) {
    console.error('Could not remove a deleted Blob attachment.', error);
  }
}

async function removeStoredBlobs(blobUrls) {
  for (const blobUrl of blobUrls) {
    await removeStoredBlob(blobUrl);
  }
}

module.exports = {
  uploadBlobFile,
  uploadBlobFiles,
  discardUploadedBlobs,
  removeStoredBlob,
  removeStoredBlobs
};
