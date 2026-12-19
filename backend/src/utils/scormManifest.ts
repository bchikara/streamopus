import type { ScormVersion } from './lmsRules';

/**
 * imsmanifest.xml for a one-video SCORM package (adv-scorm-lms), pure. One
 * organization with one item, launching one SCO (index.html, the player in
 * utils/scormPlayer.ts) that lists every file of the package.
 *
 * SCORM 1.2: IMS Content Packaging 1.1.2 namespace, `adlcp:scormtype` (lower
 * case), `adlcp:masteryscore` when a quiz decides passed / failed.
 * SCORM 2004 4th edition: IMS CP 1.1, `adlcp:scormType`, and the completion
 * rule written as `adlcp:completionThreshold` (completed by the progress
 * measure the player reports, at the creator's percent).
 *
 * No xsi:schemaLocation: the ADL test suite then expects the .xsd files inside
 * the package, and every LMS reads the manifest by its namespaces.
 * Checked by utils/scormValidate.ts in `__checks__/lms-rules.check.ts`.
 */

export interface ManifestInput {
  version: ScormVersion;
  identifier: string;
  title: string;
  /** Every file of the package except the manifest, '/'-separated, relative; the first is the launch page. */
  files: string[];
  passPercent: number;
  /** Quiz pass mark (percent) when the package has a quiz. */
  masteryPercent?: number;
}

export const NS = {
  scorm12: { cp: 'http://www.imsproject.org/xsd/imscp_rootv1p1p2', adlcp: 'http://www.adlnet.org/xsd/adlcp_rootv1p2' },
  scorm2004: {
    cp: 'http://www.imsglobal.org/xsd/imscp_v1p1', adlcp: 'http://www.adlnet.org/xsd/adlcp_v1p3',
    adlseq: 'http://www.adlnet.org/xsd/adlseq_v1p3', adlnav: 'http://www.adlnet.org/xsd/adlnav_v1p3', imsss: 'http://www.imsglobal.org/xsd/imsss',
  },
} as const;

export const SCHEMA_VERSION: Readonly<Record<ScormVersion, string>> = { scorm12: '1.2', scorm2004: '2004 4th Edition' };

/** Text and attribute values escaped for XML 1.0; characters XML cannot hold are dropped. */
export function xmlEscape(s: string): string {
  return s
    .replace(/[^\u0009\u000a\u000d -퟿-�\u{10000}-\u{10ffff}]/gu, '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

const fileLines = (files: string[]): string => files.map((f) => `      <file href="${xmlEscape(f)}"/>`).join('\n');

function manifest12(m: ManifestInput): string {
  const title = xmlEscape(m.title);
  const mastery = m.masteryPercent !== undefined ? `\n        <adlcp:masteryscore>${Math.round(m.masteryPercent)}</adlcp:masteryscore>` : '';
  return `<?xml version="1.0" encoding="UTF-8"?>
<manifest identifier="${m.identifier}" version="1"
  xmlns="${NS.scorm12.cp}"
  xmlns:adlcp="${NS.scorm12.adlcp}">
  <metadata>
    <schema>ADL SCORM</schema>
    <schemaversion>${SCHEMA_VERSION.scorm12}</schemaversion>
  </metadata>
  <organizations default="${m.identifier}-org">
    <organization identifier="${m.identifier}-org">
      <title>${title}</title>
      <item identifier="${m.identifier}-item" identifierref="${m.identifier}-sco" isvisible="true">
        <title>${title}</title>${mastery}
      </item>
    </organization>
  </organizations>
  <resources>
    <resource identifier="${m.identifier}-sco" type="webcontent" adlcp:scormtype="sco" href="${xmlEscape(m.files[0])}">
${fileLines(m.files)}
    </resource>
  </resources>
</manifest>
`;
}

function manifest2004(m: ManifestInput): string {
  const title = xmlEscape(m.title);
  const threshold = (Math.min(100, Math.max(0, m.passPercent)) / 100).toFixed(2);
  return `<?xml version="1.0" encoding="UTF-8"?>
<manifest identifier="${m.identifier}" version="1"
  xmlns="${NS.scorm2004.cp}"
  xmlns:adlcp="${NS.scorm2004.adlcp}"
  xmlns:adlseq="${NS.scorm2004.adlseq}"
  xmlns:adlnav="${NS.scorm2004.adlnav}"
  xmlns:imsss="${NS.scorm2004.imsss}">
  <metadata>
    <schema>ADL SCORM</schema>
    <schemaversion>${SCHEMA_VERSION.scorm2004}</schemaversion>
  </metadata>
  <organizations default="${m.identifier}-org">
    <organization identifier="${m.identifier}-org">
      <title>${title}</title>
      <item identifier="${m.identifier}-item" identifierref="${m.identifier}-sco" isvisible="true">
        <title>${title}</title>
        <adlcp:completionThreshold completedByMeasure="true" minProgressMeasure="${threshold}"/>
      </item>
    </organization>
  </organizations>
  <resources>
    <resource identifier="${m.identifier}-sco" type="webcontent" adlcp:scormType="sco" href="${xmlEscape(m.files[0])}">
${fileLines(m.files)}
    </resource>
  </resources>
</manifest>
`;
}

export function buildManifest(m: ManifestInput): string {
  if (m.files.length === 0) throw new Error('A package needs a launch page');
  return m.version === 'scorm12' ? manifest12(m) : manifest2004(m);
}
