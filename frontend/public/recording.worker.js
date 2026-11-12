/**
 * Recording Upload Web Worker
 *
 * Runs off the main thread — never throttled by the browser even when the tab is backgrounded.
 * Handles multipart upload of a completed recording Blob directly to Cloudflare R2.
 *
 * Message protocol:
 *   Main → Worker: { type: 'UPLOAD', payload: { blob, metadata, apiOrigin } }
 *   Worker → Main: { type: 'PROGRESS', payload: { percent, uploadedBytes, totalBytes, speed } }
 *   Worker → Main: { type: 'COMPLETE', payload: { key, uploadId } }
 *   Worker → Main: { type: 'ERROR', payload: { message } }
 *   Main → Worker: { type: 'ABORT' }
 *
 * Auth: relies on the HTTP-only accessToken cookie (credentials:'include').
 * No token is stored in JS memory.
 */

const PART_SIZE = 5 * 1024 * 1024; // 5 MB — R2 minimum part size
const MAX_CONCURRENT = 3;
const MAX_RETRIES = 4;

let aborted = false;

self.onmessage = async (event) => {
  const { type, payload } = event.data;

  if (type === 'ABORT') {
    aborted = true;
    return;
  }

  if (type === 'UPLOAD') {
    aborted = false;
    const { blob, metadata, apiOrigin } = payload;
    try {
      await runUpload(blob, metadata, apiOrigin);
    } catch (err) {
      self.postMessage({ type: 'ERROR', payload: { message: err.message || String(err) } });
    }
  }
};

async function runUpload(blob, metadata, apiOrigin) {
  const graphqlUrl = `${apiOrigin}/graphql`;
  const totalParts = Math.ceil(blob.size / PART_SIZE);
  const mimeType = blob.type || 'video/webm';
  const fileType = mimeType.startsWith('audio/') ? 'audio' : 'video';
  // Safari records MP4, everything else WebM. The extension becomes the R2 key's,
  // so keep it truthful rather than hardcoding .webm.
  const ext = mimeType.includes('mp4') ? (fileType === 'audio' ? 'm4a' : 'mp4') : 'webm';
  const fileName = `${metadata.participantId}_${metadata.streamType}_${metadata.recordingId}_s${metadata.segmentIndex}.${ext}`;

  if (!metadata.projectId) {
    throw new Error('upload metadata.projectId is required');
  }

  const initData = await gql(graphqlUrl, `
    mutation InitiateMultipartUpload($input: InitiateMultipartUploadInput!) {
      initiateMultipartUpload(input: $input) {
        success message uploadId key mongoId totalParts
      }
    }
  `, {
    input: {
      projectId: metadata.projectId,
      sessionId: metadata.sessionId || null,
      recordingClientId: metadata.recordingId || null,
      // Marks this upload as one segment of a take: the server stores it and
      // waits for the take-complete call instead of minting a Recording.
      streamType: metadata.streamType,
      segmentIndex: metadata.segmentIndex,
      segmentStartMs: Math.max(0, Math.round(metadata.segmentStartMs || 0)),
      fileName,
      fileSize: blob.size,
      fileType,
      mimeType,
      totalParts,
    }
  });

  if (!initData.initiateMultipartUpload.success) {
    throw new Error(initData.initiateMultipartUpload.message);
  }

  const { uploadId } = initData.initiateMultipartUpload;

  // Step 2: Upload parts in parallel batches
  const parts = [];
  let uploadedBytes = 0;
  const startTime = Date.now();

  for (let batch = 0; batch < totalParts; batch += MAX_CONCURRENT) {
    if (aborted) throw new Error('Upload aborted');

    const batchParts = [];
    for (let i = batch; i < Math.min(batch + MAX_CONCURRENT, totalParts); i++) {
      batchParts.push(i);
    }

    await Promise.all(batchParts.map(async (partIndex) => {
      const partNumber = partIndex + 1;
      const start = partIndex * PART_SIZE;
      const end = Math.min(start + PART_SIZE, blob.size);
      const partBlob = blob.slice(start, end);

      // Get presigned URL
      const urlData = await gql(graphqlUrl, `
        mutation GetPresignedUploadUrl($uploadId: String!, $partNumber: Int!) {
          getPresignedUploadUrl(uploadId: $uploadId, partNumber: $partNumber) {
            success url partNumber
          }
        }
      `, { uploadId, partNumber });

      const { url } = urlData.getPresignedUploadUrl;

      // Upload part directly to R2 with retry
      const ETag = await uploadPartWithRetry(url, partBlob, MAX_RETRIES, (loaded) => {
        // Progress is approximate since parallel uploads overlap
        uploadedBytes += loaded;
        const elapsed = (Date.now() - startTime) / 1000;
        const speed = elapsed > 0 ? uploadedBytes / elapsed : 0;
        self.postMessage({
          type: 'PROGRESS',
          payload: {
            percent: Math.min(99, Math.round((uploadedBytes / blob.size) * 100)),
            uploadedBytes: Math.min(uploadedBytes, blob.size),
            totalBytes: blob.size,
            speed,
          }
        });
      });

      // Mark part complete in backend
      await gql(graphqlUrl, `
        mutation CompletePart($input: CompletePartInput!) {
          completePart(input: $input) { success partNumber }
        }
      `, { input: { uploadId, partNumber, ETag, size: partBlob.size } });

      parts.push({ partNumber, ETag });
    }));
  }

  if (aborted) throw new Error('Upload aborted');

  // Step 3: Finalize
  const finalData = await gql(graphqlUrl, `
    mutation FinalizeMultipartUpload($uploadId: String!) {
      finalizeMultipartUpload(uploadId: $uploadId) {
        success key url recordingId
      }
    }
  `, { uploadId });

  if (!finalData.finalizeMultipartUpload.success) {
    throw new Error('Finalize failed');
  }

  self.postMessage({
    type: 'COMPLETE',
    payload: {
      key: finalData.finalizeMultipartUpload.key,
      uploadId,
      recordingId: metadata.recordingId,
      participantId: metadata.participantId,
      streamType: metadata.streamType,
    }
  });
}

async function uploadPartWithRetry(url, blob, retriesLeft, onProgress) {
  try {
    return await uploadPart(url, blob, onProgress);
  } catch (err) {
    if (retriesLeft <= 0 || aborted) throw err;
    await sleep(1000 * (MAX_RETRIES - retriesLeft + 1));
    return uploadPartWithRetry(url, blob, retriesLeft - 1, onProgress);
  }
}

function uploadPart(url, blob, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();

    let lastLoaded = 0;
    xhr.upload.addEventListener('progress', (e) => {
      if (e.lengthComputable) {
        const delta = e.loaded - lastLoaded;
        lastLoaded = e.loaded;
        onProgress(delta);
      }
    });

    xhr.addEventListener('load', () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        const etag = xhr.getResponseHeader('ETag');
        resolve(etag ? etag.replace(/"/g, '') : '');
      } else {
        reject(new Error(`Part upload failed: ${xhr.status}`));
      }
    });

    xhr.addEventListener('error', () => reject(new Error('Network error')));
    xhr.addEventListener('abort', () => reject(new Error('Aborted')));

    xhr.open('PUT', url);
    xhr.send(blob);
  });
}

async function gql(url, query, variables) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include', // HTTP-only cookie carries auth — no token in JS memory
    body: JSON.stringify({ query, variables }),
  });

  const json = await res.json();
  if (json.errors) throw new Error(json.errors[0].message);
  return json.data;
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}
