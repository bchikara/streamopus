// Run: node --experimental-strip-types --no-warnings lib/phoneCamera/__checks__/phone-camera.check.mjs
// Phone camera identities (lib/phoneCamera/identity.ts): only `phone:<24 hex>` is a phone, and it reads back its owner.
const { ownerOfPhone, phoneIdentity, isPhoneKey, phoneLabel } = await import('../identity.ts');
let fail = 0;
const t = (n, ok, x = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + n + (x ? '  ' + x : '')); };
const ID = '64b7f0c2a1b2c3d4e5f60718';
t('identity is phone:<id>', phoneIdentity(ID) === `phone:${ID}`);
t('owner read back', ownerOfPhone(phoneIdentity(ID)) === ID);
t('an account id is not a phone', ownerOfPhone(ID) === null && !isPhoneKey(ID));
t('junk is not a phone', ownerOfPhone('phone:') === null && ownerOfPhone('phone:abc') === null && ownerOfPhone(null) === null && ownerOfPhone(`phone:${ID}x`) === null);
t('label', phoneLabel('Sam') === 'Sam’s phone' && phoneLabel('Chris') === 'Chris’ phone' && phoneLabel('') === 'Phone camera', phoneLabel('Sam'));
process.exit(fail ? 1 : 0);
