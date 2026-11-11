import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { ImageResponse } from 'next/og';

// Share card for the homepage: the headline beside a real frame of the
// episode, with the lime "moments found" note. Rendered at build time.

export const alt = 'Cue: record one conversation, leave with a week of posts';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

export default async function OpengraphImage() {
  const poster = await readFile(path.join(process.cwd(), 'public/landing/tape/poster.jpg'));
  const src = `data:image/jpeg;base64,${poster.toString('base64')}`;
  return new ImageResponse(
    (
      <div style={{ width: '100%', height: '100%', display: 'flex', background: '#fff', padding: 64, gap: 48, alignItems: 'center' }}>
        <div style={{ display: 'flex', flexDirection: 'column', flex: 1 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, fontSize: 40, fontWeight: 700 }}>
            <div style={{ width: 14, height: 14, borderRadius: 7, background: '#FF3B1F' }} />
            Cue
          </div>
          <div style={{ marginTop: 40, fontSize: 64, fontWeight: 700, lineHeight: 1.02, letterSpacing: -2 }}>
            Record one conversation. Leave with a week of posts.
          </div>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', width: 520, gap: 20 }}>
          <img src={src} width={520} height={292} style={{ borderRadius: 20, objectFit: 'cover' }} alt="" />
          <div style={{ display: 'flex', alignSelf: 'flex-start', border: '3px solid #000', background: '#C7F000', borderRadius: 999, padding: '10px 22px', fontSize: 26, fontWeight: 600 }}>
            Cue found 3 moments worth posting
          </div>
        </div>
      </div>
    ),
    size,
  );
}
