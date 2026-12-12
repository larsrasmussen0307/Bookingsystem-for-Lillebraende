// Laver nye engangs-startkoder til de tre familier og skriver dem (kun som hash) i src/seed.js.
// Brug: npm run startkoder → commit og deploy. Koderne virker kun for familier, der endnu ikke har valgt eget password.
// For at nulstille en families password: sæt pw_hash = NULL for familien i D1-konsollen og deploy igen.
import { webcrypto as crypto } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { hashPassword } from '../src/crypto.js';

const users = { linelars: 'Line & Lars', bonnechristina: 'Bønne & Christina', christiangry: 'Christian & Gry' };
const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
const code = () => Array.from(crypto.getRandomValues(new Uint8Array(10)), b => alphabet[b % alphabet.length]).join('');

const seed = {};
console.log('\nStartkoder (giv hver familie deres – de vælger eget password ved første login):\n');
for (const [id, name] of Object.entries(users)) {
  const pw = code();
  seed[id] = await hashPassword(pw);
  console.log(`  ${name.padEnd(20)} User ID: ${id.padEnd(16)} Startkode: ${pw}`);
}
writeFileSync(new URL('../src/seed.js', import.meta.url),
  '// Hash af startkoderne (laves af scripts/startkoder.mjs). Selve koderne gemmes ikke her.\nexport const SEED = ' + JSON.stringify(seed, null, 2) + ';\n');
console.log('\nsrc/seed.js er opdateret.\n');
