import 'server-only';
import { isBotMuted } from '@/lib/bot-mute';
import { sql } from '@/lib/db/client';
import { escapeTelegramText, sendTelegramManyAs } from '@/lib/telegram';

// CRM Telegram lid-boti mantiqi. Xodim botidan (TELEGRAM_BOT_TOKEN) alohida —
// o'z tokeni CRM_BOT_TOKEN. Token/secret keyin env/secret orqali beriladi;
// yo'q bo'lsa handler jim no-op qiladi (webhook baribir 200 qaytaradi).
//
// Webhook'ni ulash (token berilgandan keyin, bir marta):
//   curl "https://api.telegram.org/bot<CRM_BOT_TOKEN>/setWebhook" \
//     -d url="https://www.persons-staffs.uz/staff/api/crm-bot" \
//     -d secret_token="<CRM_BOT_SECRET>"

const TOKEN = process.env.CRM_BOT_TOKEN;
export const CRM_BOT_SECRET = process.env.CRM_BOT_SECRET;

type TgContact = { phone_number?: string; user_id?: number };
type TgMessage = { chat: { id: number }; from?: { id: number; username?: string }; text?: string; contact?: TgContact };
type TgCallback = { id: string; from: { id: number }; data?: string; message?: { chat: { id: number }; message_id: number } };
export type TgUpdate = { message?: TgMessage; callback_query?: TgCallback };

// CRM lid-botidan ixtiyoriy chatga xabar yuborish (lead-message route uchun).
// Token yo'q bo'lsa yoki xatolik bo'lsa false qaytaradi.
export async function sendToChat(chatId: number, text: string): Promise<boolean> {
  if (!TOKEN) return false;
  // CEO switched this bot off for today (Platforma › Bot va dam olish kunlari).
  if (isBotMuted()) return false;
  try {
    const r = await fetch(`https://api.telegram.org/bot${TOKEN}/sendMessage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text }),
    });
    return r.ok;
  } catch (e) {
    console.error('[crm-bot] sendToChat failed', e);
    return false;
  }
}

async function tg(method: string, body: Record<string, unknown>): Promise<void> {
  if (!TOKEN) return;
  try {
    await fetch(`https://api.telegram.org/bot${TOKEN}/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch (e) {
    console.error('[crm-bot] tg send failed', method, e);
  }
}

const send = (chatId: number, text: string, replyMarkup?: unknown) =>
  tg('sendMessage', { chat_id: chatId, text, parse_mode: 'HTML', ...(replyMarkup ? { reply_markup: replyMarkup } : {}) });

const CONTACT_KB = {
  keyboard: [[{ text: '📱 Telefon raqamni yuborish', request_contact: true }]],
  resize_keyboard: true,
  one_time_keyboard: true,
};
const REMOVE_KB = { remove_keyboard: true };

const last9 = (phone: string) => phone.replace(/\D/g, '').slice(-9);
const looksLikePhone = (t: string) => t.replace(/\D/g, '').length >= 7;

// Sales team for bot leads: Office and Sales managers (primary or extra position).
const SALES_ROLES = ['office_manager', 'sales_manager'];

/** Round-robin owner: the sales person who got a bot lead longest ago (none if no team). */
const nextOwner = () => sql<{ id: string }[]>`
  select p.id from profiles p
  where p.is_active and (p.role::text = any(${SALES_ROLES}) or exists (
    select 1 from profile_roles r where r.user_id = p.id and r.role::text = any(${SALES_ROLES})))
  order by (select max(l.created_at) from crm_leads l where l.owner_id = p.id and l.source = 'telegram') asc nulls first, p.created_at
  limit 1`;

/** Speed-to-lead: tell the owner (or the whole sales team) on the staff bot right away. */
async function notifyNewLead(leadId: string, name: string, phone: string) {
  const [owner] = await sql<{ telegram_id: number | null }[]>`
    select p.telegram_id from crm_leads l join profiles p on p.id = l.owner_id where l.id = ${leadId}`;
  const ids = owner?.telegram_id
    ? [owner.telegram_id]
    : (
        await sql<{ telegram_id: number }[]>`
          select distinct p.telegram_id from profiles p where p.is_active and p.telegram_id is not null
            and (p.role::text = any(${SALES_ROLES}) or exists (select 1 from profile_roles r where r.user_id = p.id and r.role::text = any(${SALES_ROLES})))`
      ).map((r) => r.telegram_id);
  if (!ids.length) return;
  await sendTelegramManyAs(
    'report',
    ids,
    `🆕 <b>Yangi lid — Telegram bot</b>\n${escapeTelegramText(name)} · ${escapeTelegramText(phone)}\n\n15 daqiqa ichida bog‘laning: Operation HQ › Sales › Telegram.`,
    { record: false },
  );
}

/**
 * A phone that is already a student's or parent's contact only connects
 * Telegram — never a lead (owner, 2026-10-24). Every matching contact is
 * linked, so a parent of two children gets both. Returns the students' names.
 */
async function connectKnown(chatId: number, phone: string, username: string | null): Promise<string[]> {
  const l9 = last9(phone);
  if (!l9) return [];
  const rows = await sql<{ name: string }[]>`
    with hit as (
      update crm_contacts c set telegram_chat_id = ${chatId}, telegram_username = ${username}
      from crm_students s
      where s.id = c.student_id and s.archived_at is null and right(regexp_replace(coalesce(c.phone, ''), '[^0-9]', '', 'g'), 9) = ${l9}
      returning s.full_name as name
    )
    select distinct name from hit order by name`;
  return rows.map((r) => r.name);
}

const connectedText = (names: string[]) =>
  `✅ Siz <b>${names.map(escapeTelegramText).join(', ')}</b> ning vakili sifatida ulandingiz.\nMarkazdan davomat, to‘lov va e’lonlar shu yerga keladi.`;

const OFERTA_URL = 'https://claude.ai/artifact/7anQNUj1sA6aDJLND1bkCA';
const OFERTA_VERSION = '1.0';

const CHOOSE_KB = {
  inline_keyboard: [
    [{ text: '🆕 Yangi o‘quvchi', callback_data: 'new' }],
    [{ text: '🎓 Persons o‘quvchisi', callback_data: 'old' }],
  ],
};
const OFERTA_KB = {
  inline_keyboard: [
    [{ text: '📄 Ofertani o‘qish', url: OFERTA_URL }],
    [{ text: '✅ Tanishdim va roziman', callback_data: 'oferta_ok' }],
  ],
};

const setStep = (chatId: number, step: string) =>
  sql`update crm_bot_sessions set step = ${step}, updated_at = now() where chat_id = ${chatId}`;

async function welcome(chatId: number) {
  await sql`
    insert into crm_bot_sessions (chat_id, step, phone, updated_at)
    values (${chatId}, 'choose', null, now())
    on conflict (chat_id) do update set step = 'choose', phone = null, updated_at = now()`;
  await send(chatId, 'Assalomu alaykum! 👋\nPersons Education ga xush kelibsiz.\n\nKimsiz?', CHOOSE_KB);
}

async function sendOferta(chatId: number, prefix = '') {
  await setStep(chatId, 'await_oferta');
  await send(
    chatId,
    `${prefix}Ro‘yxatdan o‘tishdan oldin ommaviy oferta bilan tanishing.\n\n` +
      '<b>Eng muhim shartlar qisqacha:</b>\n' +
      '• Oylik to‘lov oldindan, o‘quv oyining birinchi darsigacha to‘lanadi.\n' +
      '• Bir o‘quv oyi — 12 ta asosiy dars. Bonus darslar bepul.\n' +
      '• Sababsiz qoldirilgan darslar qayta o‘tilmaydi va puli qaytarilmaydi.\n' +
      '• 3 marta sababsiz dars qoldirgan o‘quvchi guruhdan chetlatilishi mumkin.\n' +
      '• O‘qishni istalgan vaqtda to‘xtatish mumkin: o‘tilmagan darslar puli qaytariladi.\n' +
      '• 18 yoshga to‘lmagan o‘quvchi uchun ota-onasi rozilik beradi.\n\n' +
      'To‘liq matnni o‘qib chiqing va «✅ Tanishdim va roziman» tugmasini bosing.',
    OFERTA_KB,
  );
}

async function handleCallback(cb: TgCallback): Promise<void> {
  await tg('answerCallbackQuery', { callback_query_id: cb.id });
  const chatId = cb.message?.chat.id;
  const messageId = cb.message?.message_id;
  if (!chatId) return;
  const [session] = await sql<{ step: string; phone: string | null }[]>`
    select step, phone from crm_bot_sessions where chat_id = ${chatId}`;
  if (!session) {
    await welcome(chatId);
    return;
  }
  const dropButtons = () => tg('editMessageReplyMarkup', { chat_id: chatId, message_id: messageId });

  if (cb.data === 'new' && session.step === 'choose') {
    await dropButtons();
    await sendOferta(chatId);
    return;
  }
  if (cb.data === 'old' && session.step === 'choose') {
    await dropButtons();
    await setStep(chatId, 'await_phone');
    await send(chatId, 'Telefon raqamingizni yuboring — sizni bazadan topamiz 👇', CONTACT_KB);
    return;
  }
  if (cb.data === 'oferta_ok' && session.step === 'await_oferta') {
    await dropButtons();
    if (session.phone) {
      // «Persons o'quvchisi» yo'lidan kelgan, raqami bazada topilmagan — raqam allaqachon bor.
      await setStep(chatId, 'await_name_ok');
      await send(chatId, '✅ Rahmat! Endi ism va familyangizni yozing (masalan: <b>Ali Valiyev</b>).', REMOVE_KB);
    } else {
      await setStep(chatId, 'await_phone_new');
      await send(chatId, '✅ Rahmat! Endi telefon raqamingizni yuboring 👇', CONTACT_KB);
    }
  }
  // Eski yoki takroriy tugma bosilsa — jim e'tiborsiz qoldiriladi.
}

export async function handleBotUpdate(update: TgUpdate): Promise<void> {
  if (update.callback_query) {
    await handleCallback(update.callback_query);
    return;
  }
  const msg = update.message;
  if (!msg || !msg.chat) return;
  const chatId = msg.chat.id;
  const text = (msg.text ?? '').trim();

  if (text === '/start' || text.startsWith('/start')) {
    await welcome(chatId);
    return;
  }

  const [session] = await sql<{ step: string; phone: string | null }[]>`
    select step, phone from crm_bot_sessions where chat_id = ${chatId}`;
  if (!session) {
    await welcome(chatId); // har qanday xabar oqimni boshlaydi
    return;
  }

  if (session.step === 'choose') {
    await send(chatId, 'Iltimos, quyidagilardan birini tanlang 👇', CHOOSE_KB);
    return;
  }
  if (session.step === 'await_oferta') {
    await send(chatId, 'Davom etish uchun oferta bilan tanishib, «✅ Tanishdim va roziman» tugmasini bosing.', OFERTA_KB);
    return;
  }

  // await_phone — «Persons o'quvchisi»; await_phone_new — oferta qabul qilingandan keyin.
  if (session.step === 'await_phone' || session.step === 'await_phone_new') {
    // Faqat o'z kontaktini qabul qilamiz; yoki yozilgan raqam.
    let phone: string | null = null;
    if (msg.contact?.phone_number && (!msg.contact.user_id || msg.contact.user_id === msg.from?.id)) {
      phone = msg.contact.phone_number;
    } else if (text && looksLikePhone(text)) {
      phone = text;
    }
    if (!phone) {
      await send(chatId, 'Iltimos, telefon raqamingizni pastdagi tugma orqali yuboring yoki yozib qoldiring.', CONTACT_KB);
      return;
    }
    try {
      const names = await connectKnown(chatId, phone, msg.from?.username ?? null);
      if (names.length) {
        await sql`update crm_bot_sessions set step = 'done', phone = ${phone}, updated_at = now() where chat_id = ${chatId}`;
        await send(chatId, `Sizni oilamizdan ko‘rib turganimizdan xursandmiz! 🎉\n\n${connectedText(names)}`, REMOVE_KB);
        return;
      }
    } catch (e) {
      console.error('[crm-bot] connect failed', e);
      await send(chatId, 'Kechirasiz, texnik xatolik yuz berdi. Birozdan so‘ng qayta urinib ko‘ring.');
      return;
    }
    await sql`update crm_bot_sessions set phone = ${phone}, updated_at = now() where chat_id = ${chatId}`;
    if (session.step === 'await_phone') {
      // Bazada yo'q — yangi o'quvchi sifatida oferta orqali davom etadi.
      await send(chatId, 'Bu raqam o‘quvchilar bazasida topilmadi.', REMOVE_KB);
      await sendOferta(chatId, 'Yangi o‘quvchi sifatida ro‘yxatdan o‘tamiz.\n');
      return;
    }
    await setStep(chatId, 'await_name_ok');
    await send(chatId, 'Rahmat! ✅\nEndi ism va familyangizni yozing (masalan: <b>Ali Valiyev</b>).', REMOVE_KB);
    return;
  }

  // await_name_ok — ofertaga rozi bo'lgan; await_name — yangilanishdan oldin boshlangan eski sessiyalar.
  if (session.step === 'await_name' || session.step === 'await_name_ok') {
    const ofertaLog = `Ommaviy ofertaga (${OFERTA_VERSION}-tahrir) Telegram botda «Tanishdim va roziman» tugmasi orqali rozilik berdi`;
    const acceptedOferta = session.step === 'await_name_ok';
    const name = text.slice(0, 120);
    if (!name) {
      await send(chatId, 'Iltimos, ism va familyangizni yozing (masalan: Ali Valiyev).');
      return;
    }
    const phone = session.phone ?? '';
    const l9 = last9(phone);
    const username = msg.from?.username ?? null;
    const greeting = `Hurmatli <b>${escapeTelegramText(name)}</b>, sizni oilamizdan ko‘rib turganimizdan xursandmiz! 🎉\nBu bot orqali sizga markazimiz yangiliklari va xabarlari borib turadi.`;
    try {
      // Added as a student/parent between the two steps: still only connect.
      const names = await connectKnown(chatId, phone, username);
      if (names.length) {
        await send(chatId, `${greeting}\n\n${connectedText(names)}`, REMOVE_KB);
      } else {
        // A lead already on the board with this phone (added by a manager) is
        // linked to this chat instead of opening a duplicate (owner, 2026-10-22).
        const [known] = l9
          ? await sql<{ id: string }[]>`
              select id from crm_leads
              where archived_at is null and right(regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g'), 9) = ${l9}
              order by created_at desc limit 1`
          : [];
        if (known) {
          await sql`update crm_leads set telegram_chat_id = ${chatId}, telegram_username = ${username},
            name = coalesce(nullif(name, ''), ${name}), updated_at = now() where id = ${known.id}`;
          await sql`insert into crm_lead_log (lead_id, text) values (${known.id}, 'Telegram botga ulandi (telefon raqami orqali)')`;
          if (acceptedOferta) await sql`insert into crm_lead_log (lead_id, text) values (${known.id}, ${ofertaLog})`;
        } else {
          // section_id = null → Operation HQ › Sales'dagi «Telegram» ustuni (CRM'da «So'rovlar»).
          const [owner] = await nextOwner();
          const [lead] = await sql<{ id: string }[]>`
            insert into crm_leads (section_id, name, phone, source, status, branch, telegram_chat_id, telegram_username, owner_id)
            values (null, ${name}, ${phone}, 'telegram', 'open', 'persons_lc', ${chatId}, ${username}, ${owner?.id ?? null})
            returning id`;
          await sql`insert into crm_lead_log (lead_id, text) values (${lead.id}, 'Telegram botda /start bosib ro‘yxatdan o‘tdi')`;
          if (acceptedOferta) await sql`insert into crm_lead_log (lead_id, text) values (${lead.id}, ${ofertaLog})`;
          await notifyNewLead(lead.id, name, phone).catch((e) => console.error('[crm-bot] notify failed', e));
        }
        await send(chatId, `${greeting}\n\n✅ Arizangiz qabul qilindi!\nTez orada menejerlarimiz siz bilan bog‘lanadi.`, REMOVE_KB);
      }
      await sql`update crm_bot_sessions set step = 'done', updated_at = now() where chat_id = ${chatId}`;
    } catch (e) {
      console.error('[crm-bot] resolve failed', e);
      await send(chatId, 'Kechirasiz, texnik xatolik yuz berdi. Birozdan so‘ng qayta urinib ko‘ring.');
    }
    return;
  }

  // step = 'done' yoki noma'lum — qayta boshlash taklifi.
  await send(chatId, 'Qayta ro‘yxatdan o‘tish uchun /start buyrug‘ini yuboring.');
}
