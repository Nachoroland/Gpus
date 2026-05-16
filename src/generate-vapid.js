/**
 * generate-vapid.js
 * Run once: node src/generate-vapid.js
 * Copy the output into your .env file.
 */

const webpush = require('web-push');
const keys = webpush.generateVAPIDKeys();

console.log('\n✅ VAPID keys generated. Add these to your .env file:\n');
console.log(`VAPID_PUBLIC_KEY=${keys.publicKey}`);
console.log(`VAPID_PRIVATE_KEY=${keys.privateKey}`);
console.log('\nAlso set your email:');
console.log(`VAPID_EMAIL=mailto:your@email.com`);
console.log('');
