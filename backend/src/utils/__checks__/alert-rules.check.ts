// Standalone check for alert events, the rude-word guard and the Alerts layer
// (utils/alertEvent.ts, utils/alertGuard.ts, utils/alertLayer.ts).
//
//   run (from backend/):  npx tsx src/utils/__checks__/alert-rules.check.ts
//
// Asserts: events are normalized whatever the source (kinds checked, names and messages cleaned,
// capped and masked, amounts clamped); test alerts get believable defaults; the guard masks rude
// words without hitting harmless ones and never speaks them or links; the layer's props are cleaned
// with defaults and the scene rules keep an Alerts layer; templates format names and amounts.

import { normalizeAlert, parseTestAlert } from '../alertEvent';
import { isRude, maskProfanity, speechMs, speechText, SPEECH_MAX_CHARS } from '../alertGuard';
import { alertLayerProps, alertTemplate, findAlertLayer, formatAlert, formatAmount } from '../alertLayer';
import { sanitizeLayer } from '../sceneSchema';

let failed = 0;
const t = (name: string, ok: boolean, extra = ''): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}${extra ? `  ${extra}` : ''}\n`);
};

// Events.
const bad = normalizeAlert({ kind: 'hug', name: 'x' }, 'test', 'a', 1);
t('unknown kind refused', !bad.ok);
t('missing name refused', !normalizeAlert({ kind: 'follow', name: '   ' }, 'twitch', 'a', 1).ok);
t('non-object refused', !normalizeAlert('follow', 'twitch', 'a', 1).ok);
const ev = normalizeAlert({ kind: 'tip', name: '  Ada\u0000\u200b  Lovelace ', amount: 5.555, currency: 'usd', message: 'x'.repeat(500) }, 'streamlabs', 'id1', 42);
t('valid event normalized', ev.ok && ev.event.name === 'Ada Lovelace' && ev.event.amount === 5.56 && ev.event.currency === 'USD' && ev.event.source === 'streamlabs' && ev.event.at === 42 && ev.event.id === 'id1');
t('message capped at 200', ev.ok && ev.event.message?.length === 200);
const neg = normalizeAlert({ kind: 'raid', name: 'Chan', amount: -3 }, 'twitch', 'a', 1);
t('negative amount dropped', neg.ok && neg.event.amount === undefined);
const huge = normalizeAlert({ kind: 'raid', name: 'Chan', amount: 1e12, currency: 'USD' }, 'twitch', 'a', 1);
t('amount clamped and currency only for tips', huge.ok && huge.event.amount === 10_000_000 && huge.event.currency === undefined);
const rude = normalizeAlert({ kind: 'follow', name: 'fuckface', message: 'you sh1t' }, 'twitch', 'a', 1);
t('rude name and message masked', rude.ok && rude.event.name === '********' && rude.event.message === 'you ****');
const longName = normalizeAlert({ kind: 'follow', name: 'n'.repeat(80) }, 'twitch', 'a', 1);
t('name capped at 40', longName.ok && longName.event.name.length === 40);

// Test alerts.
const tip = parseTestAlert({ kind: 'tip' }, 'x', 5);
t('test tip has defaults', tip.ok && tip.event.source === 'test' && tip.event.amount === 5 && tip.event.currency === 'USD' && Boolean(tip.event.message));
const named = parseTestAlert({ kind: 'follow', name: 'Grace' }, 'x', 5);
t('test keeps a given name', named.ok && named.event.name === 'Grace');
t('test needs a valid kind', !parseTestAlert({}, 'x', 5).ok && !parseTestAlert(null, 'x', 5).ok);

// Guard.
t('rude words found', isRude('FUCKING') && isRude('a$$') && isRude('b1tch') && isRude('dick'));
t('harmless words pass', ['class', 'Scunthorpe', 'assist', 'cocktail', 'Dickens', 'spice', 'shiitake'].every((w) => !isRude(w)));
t('mask keeps length and other words', maskProfanity('hi shit there').text === 'hi **** there' && maskProfanity('hello').masked === false);
t('speech reads headline and message', speechText('Ada tipped $5.00', 'Great show') === 'Ada tipped $5.00. Great show');
t('speech drops a rude message entirely', speechText('Ada tipped $5.00', 'shit show') === 'Ada tipped $5.00');
t('speech drops an already masked message', speechText('Ada tipped $5.00', '**** show') === 'Ada tipped $5.00');
t('speech names links', speechText('Ada followed', 'see https://spam.example/x now') === 'Ada followed. see a link now');
const long = speechText('Ada tipped', 'word '.repeat(100)) ?? '';
t('speech capped at a word', long.length <= SPEECH_MAX_CHARS && !long.endsWith(' '));
t('nothing sayable is null', speechText('***', '') === null);
t('speech time grows with words', speechMs('one two three') > speechMs('one'));

// Layer.
const p = alertLayerProps({ followMs: 999999, tipText: '', raidColor: 'red', commandSound: 'javascript:alert(1)', readAloud: 'yes' });
t('layer props cleaned', p.followMs === 20000 && p.tipText === '{name} tipped {amount}' && p.raidColor === '#FF8A3D' && p.commandSound === '' && p.readAloud === false);
t('every kind on by default', ['follow', 'subscribe', 'tip', 'raid', 'command'].every((k) => p[`${k}On`] === true));
const off = alertTemplate({ subscribeOn: false, subscribeMs: 3000 }, 'subscribe');
t('template reads one kind', !off.on && off.ms === 3000 && off.text.includes('{name}'));
const layer = sanitizeLayer({ id: 'al', type: 'alerts', name: 'Alerts', x: 30, y: 10, w: 40, h: 20, props: { readAloud: true, followText: '{name} is here' } });
t('scene rules keep an Alerts layer', layer?.type === 'alerts' && layer.props.readAloud === true && layer.props.followText === '{name} is here');
t('find the shown Alerts layer', findAlertLayer({ layers: [{ type: 'alerts', visible: false, props: {} }, { type: 'alerts', visible: true, props: { size: 4 } }] })?.props.size === 4 && findAlertLayer(null) === null);
t('format fills the pattern', formatAlert('{name} tipped {amount}: {message}', { name: 'Ada', amount: 5, currency: 'USD', message: 'hi' }) === 'Ada tipped $5.00: hi');
t('format without amount', formatAlert('{name} raided with {amount}', { name: 'Ada' }) === 'Ada raided with');
t('amounts as numbers', formatAmount(1234) === '1,234' && formatAmount(undefined) === '' && formatAmount(3, 'ZZZ').length > 0);

process.stdout.write(failed ? `\n${failed} FAILED\n` : '\nALL PASS\n');
process.exit(failed ? 1 : 0);
