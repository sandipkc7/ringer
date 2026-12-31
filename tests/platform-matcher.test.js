'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { matchPlatform, detectTelegramVariant } = require('../src/shared/platform-matcher.js');

test('matchPlatform matches WhatsApp Web, Telegram Web, Messenger, and Business Inbox', () => {
  assert.equal(matchPlatform('https://web.whatsapp.com/').id, 'whatsapp');
  assert.equal(matchPlatform('https://web.telegram.org/k/#@alice').id, 'telegram');
  assert.equal(matchPlatform('https://web.telegram.org/a/').id, 'telegram');
  assert.equal(matchPlatform('https://www.messenger.com/t/12345').id, 'messenger');
  assert.equal(matchPlatform('https://messenger.com/').id, 'messenger');
  assert.equal(matchPlatform('https://www.facebook.com/messages/t/12345').id, 'messenger');
  assert.equal(
    matchPlatform(
      'https://business.facebook.com/latest/inbox/all/?nav_ref=manage_page_ap_plus_inbox_message_button&asset_id=101439022604929&business_id=486939420721552&mailbox_id=101439022604929&selected_item_id=100001886653582&thread_type=FB_MESSAGE'
    ).id,
    'business'
  );
  assert.equal(
    matchPlatform('https://business.facebook.com/latest/inbox/messenger?asset_id=999999').id,
    'business'
  );
  assert.equal(
    matchPlatform('https://business.facebook.com/latest/inbox/instagram?asset_id=888888').id,
    'business'
  );

  // Non-message Facebook & Business Suite pages and unrelated sites must not match
  assert.equal(matchPlatform('https://www.facebook.com/'), null);
  assert.equal(matchPlatform('https://www.facebook.com/marketplace/'), null);
  assert.equal(matchPlatform('https://business.facebook.com/latest/home?asset_id=123'), null);
  assert.equal(matchPlatform('https://example.com/'), null);
  assert.equal(matchPlatform('chrome://extensions'), null);
  assert.equal(matchPlatform('not-a-url'), null);
});

test('detectTelegramVariant distinguishes Web K and Web A', () => {
  assert.equal(detectTelegramVariant('https://web.telegram.org/k/#123'), 'k');
  assert.equal(detectTelegramVariant('https://web.telegram.org/a/#123'), 'a');
  assert.equal(detectTelegramVariant('https://web.telegram.org/'), 'unknown');
});
