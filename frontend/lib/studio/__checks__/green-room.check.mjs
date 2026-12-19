// Run: node --experimental-strip-types lib/studio/__checks__/green-room.check.mjs
import { betterMic, deviceName, headphonesFromOutput, micKind, uplinkRating } from '../greenRoomChecks.ts';

let pass = 0;
let fail = 0;
const ok = (name, cond, got) => { if (cond) { pass++; console.log('  PASS', name); } else { fail++; console.log('  FAIL', name, '—', JSON.stringify(got)); } };

ok('names lose Chrome prefixes and USB ids', deviceName('Default - Blue Yeti (046d:0ab7)') === 'Blue Yeti', deviceName('Default - Blue Yeti (046d:0ab7)'));
ok('MacBook mic is built in', micKind('MacBook Pro Microphone (Built-in)') === 'builtin');
ok('Windows array mic is built in', micKind('Microphone Array (Realtek(R) Audio)') === 'builtin');
ok('Mac headphone-cord mic is a cord mic', micKind('External Microphone') === 'cord');
ok('AirPods mic is a cord mic', micKind('Default - Vipul’s AirPods Pro') === 'cord');
ok('a capture card is not a mic', micKind('Elgato 4K X') === 'capture' && micKind('Cam Link 4K') === 'capture' && micKind('AVerMedia Live Gamer Ultra') === 'capture');
ok('a capture card suggests a real mic', betterMic('e', [{ deviceId: 'e', label: 'Elgato 4K X' }, { deviceId: 's', label: 'Shure MV7' }])?.deviceId === 's');
ok('a USB mic is dedicated', micKind('Shure MV7') === 'dedicated' && micKind('Blue Yeti (046d:0ab7)') === 'dedicated');
const mics = [{ deviceId: 'default', label: 'Default - MacBook Pro Microphone' }, { deviceId: 'a', label: 'MacBook Pro Microphone' }, { deviceId: 'b', label: 'Blue Yeti' }];
ok('suggests the USB mic over the laptop mic', betterMic('a', mics)?.deviceId === 'b');
ok('no suggestion when already on a good mic', betterMic('b', mics) === null);
ok('no suggestion when there is nothing better', betterMic('a', mics.slice(0, 2)) === null);
ok('AirPods output means headphones', headphonesFromOutput('AirPods Pro') === true);
ok('a gaming headset means headphones', headphonesFromOutput('HyperX Cloud II') === true);
ok('laptop speakers mean no headphones', headphonesFromOutput('MacBook Pro Speakers') === false);
ok('unknown output (Safari/Firefox) means ask', headphonesFromOutput('') === null && headphonesFromOutput(undefined) === null);
ok('a generic output name means ask, not warn', headphonesFromOutput('Default Audio Output') === null);
ok('an AirPods mic implies headphones even without an output list', headphonesFromOutput('', 'AirPods Pro') === true);
ok('uplink ratings', uplinkRating(12) === 'good' && uplinkRating(3) === 'ok' && uplinkRating(1.2) === 'slow');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
