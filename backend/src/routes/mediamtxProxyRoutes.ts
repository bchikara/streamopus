import express, { Request, Response } from 'express';
import axios from 'axios';

const router = express.Router();

// Add raw body parser for SDP content
router.use(express.text({ type: 'application/sdp' }));

const MEDIAMTX_URL = process.env.MEDIAMTX_URL || 'http://localhost:8889';

// Proxy WHIP (publish) requests
router.post('/:path/whip', async (req: Request, res: Response) => {
  const { path } = req.params;
  const targetUrl = `${MEDIAMTX_URL}/${path}/whip`;

  try {
    console.log(`📤 [MediaMTX Proxy] WHIP request for path: ${path}`);

    const response = await axios.post(targetUrl, req.body, {
      headers: {
        'Content-Type': req.headers['content-type'] || 'application/sdp',
      },
      responseType: 'text',
    });

    // Forward the response headers
    if (response.headers['content-type']) {
      res.setHeader('Content-Type', response.headers['content-type']);
    }
    if (response.headers['location']) {
      res.setHeader('Location', response.headers['location']);
    }

    res.status(response.status).send(response.data);
  } catch (error: any) {
    console.error(`❌ [MediaMTX Proxy] WHIP error for ${path}:`, error.message);
    if (error.response) {
      res.status(error.response.status).send(error.response.data);
    } else {
      res.status(500).json({ error: 'MediaMTX proxy error', message: error.message });
    }
  }
});

// Proxy WHIP PATCH requests (for renegotiation - adding/removing tracks)
router.patch('/:path/whip', async (req: Request, res: Response) => {
  const { path } = req.params;
  const targetUrl = `${MEDIAMTX_URL}/${path}/whip`;

  try {
    console.log(`🔄 [MediaMTX Proxy] WHIP PATCH (renegotiation) for path: ${path}`);

    const response = await axios.patch(targetUrl, req.body, {
      headers: {
        'Content-Type': req.headers['content-type'] || 'application/sdp',
      },
      responseType: 'text',
    });

    // Forward the response headers
    if (response.headers['content-type']) {
      res.setHeader('Content-Type', response.headers['content-type']);
    }

    res.status(response.status).send(response.data);
  } catch (error: any) {
    console.error(`❌ [MediaMTX Proxy] WHIP PATCH error for ${path}:`, error.message);
    if (error.response) {
      res.status(error.response.status).send(error.response.data);
    } else {
      res.status(500).json({ error: 'MediaMTX proxy error', message: error.message });
    }
  }
});

// Proxy WHEP (play) requests
router.post('/:path/whep', async (req: Request, res: Response) => {
  const { path } = req.params;
  const targetUrl = `${MEDIAMTX_URL}/${path}/whep`;

  try {
    console.log(`📥 [MediaMTX Proxy] WHEP request for path: ${path}`);

    const response = await axios.post(targetUrl, req.body, {
      headers: {
        'Content-Type': req.headers['content-type'] || 'application/sdp',
      },
      responseType: 'text',
    });

    // Forward the response headers
    if (response.headers['content-type']) {
      res.setHeader('Content-Type', response.headers['content-type']);
    }
    if (response.headers['location']) {
      res.setHeader('Location', response.headers['location']);
    }

    res.status(response.status).send(response.data);
  } catch (error: any) {
    console.error(`❌ [MediaMTX Proxy] WHEP error for ${path}:`, error.message);
    if (error.response) {
      res.status(error.response.status).send(error.response.data);
    } else {
      res.status(500).json({ error: 'MediaMTX proxy error', message: error.message });
    }
  }
});

// Proxy DELETE requests (for cleanup)
router.delete('/:path/:protocol', async (req: Request, res: Response) => {
  const { path, protocol } = req.params;
  const targetUrl = `${MEDIAMTX_URL}/${path}/${protocol}`;

  try {
    console.log(`🗑️ [MediaMTX Proxy] DELETE request for path: ${path}/${protocol}`);

    const response = await axios.delete(targetUrl);
    res.status(response.status).send(response.data);
  } catch (error: any) {
    console.error(`❌ [MediaMTX Proxy] DELETE error:`, error.message);
    if (error.response) {
      res.status(error.response.status).send(error.response.data);
    } else {
      res.status(500).json({ error: 'MediaMTX proxy error', message: error.message });
    }
  }
});

export default router;
