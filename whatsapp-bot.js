/**
 * WhatsApp AI Chatbot
 * Menggunakan whatsapp-web.js & OpenAI API
 * 
 * Fitur:
 * - AI otomatis reply messages
 * - Support gambar & media
 * - Command-based features
 * - User context management
 * - Typing indicator
 * - Rate limiting
 */

const { Client, LocalAuth, MessageMedia } = require('whatsapp-web.js');
const qrcode = require('qrcode-terminal');
const fs = require('fs');
const path = require('path');
require('dotenv').config();
const { OpenAI } = require('openai');

// Initialize OpenAI
const openai = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY
});

// Initialize WhatsApp Client
const client = new Client({
  authStrategy: new LocalAuth(),
  puppeteer: {
    headless: true,
    args: ['--no-sandbox']
  }
});

// Store conversation history
const conversationHistory = new Map();
const userCooldowns = new Map();
const MAX_HISTORY = 10; // Keep last 10 messages per user
const COOLDOWN_TIME = 2000; // 2 seconds cooldown

// ============================================
// EVENT LISTENERS
// ============================================

client.on('qr', (qr) => {
  console.log('\n📱 Scan QR Code dengan WhatsApp Anda:');
  qrcode.generate(qr, { small: true });
  console.log('\nQR Code akan expired dalam 30 detik!\n');
});

client.on('ready', () => {
  console.log('✅ WhatsApp Bot Ready!');
  console.log('🤖 Bot siap menerima pesan...\n');
});

client.on('message', async (message) => {
  try {
    const chatId = message.from;
    const sender = message._data.notifyName || chatId;
    
    // Ignore group messages (optional)
    if (message.isGroupMsg) {
      return;
    }

    // Ignore bot's own messages
    if (message.fromMe) {
      return;
    }

    // Rate limiting check
    if (isOnCooldown(chatId)) {
      return;
    }

    // Show typing indicator
    await client.sendPresenceAvailable();
    await message.getChat().then(chat => chat.sendStateTyping());

    console.log(`\n📨 Pesan dari ${sender}:`);
    console.log(`   ${message.body}`);

    // Handle commands
    if (message.body.startsWith('/')) {
      await handleCommand(message, chatId, sender);
      return;
    }

    // Get conversation history for context
    const history = conversationHistory.get(chatId) || [];

    // Add user message to history
    history.push({
      role: 'user',
      content: message.body
    });

    // Keep only last MAX_HISTORY messages
    if (history.length > MAX_HISTORY) {
      history.shift();
    }

    // Get AI response
    const aiResponse = await getAIResponse(history, sender);

    // Add AI response to history
    history.push({
      role: 'assistant',
      content: aiResponse
    });

    // Save history
    conversationHistory.set(chatId, history);

    // Split long messages (WhatsApp limit ~4000 chars)
    const messages = splitMessage(aiResponse, 4000);

    for (const msg of messages) {
      await message.reply(msg, undefined, { sendMediaAsDocument: true });
      await sleep(500); // Delay between messages
    }

    console.log(`   🤖 Bot reply: ${aiResponse.substring(0, 100)}...`);
    setCooldown(chatId);

  } catch (error) {
    console.error('❌ Error processing message:', error);
    message.reply('❌ Maaf, terjadi error. Silakan coba lagi.');
  }
});

client.on('message_create', (message) => {
  // Optional: log outgoing messages
  // console.log('📤 Sent:', message.body);
});

client.on('disconnected', (reason) => {
  console.log('❌ WhatsApp disconnected:', reason);
});

// ============================================
// FUNCTIONS
// ============================================

/**
 * Get AI response from OpenAI
 */
async function getAIResponse(history, userName) {
  try {
    const response = await openai.chat.completions.create({
      model: 'gpt-3.5-turbo',
      messages: [
        {
          role: 'system',
          content: `Anda adalah assistant AI yang helpful, respectful, dan honest. 
          Anda berbicara dalam bahasa Indonesia dengan casual dan friendly tone.
          Nama user: ${userName}
          Jawab pertanyaan dengan singkat, jelas, dan helpful.
          Jika tidak tahu, katakan dengan jujur.
          Max 500 karakter per response.`
        },
        ...history
      ],
      temperature: 0.7,
      max_tokens: 500
    });

    return response.choices[0].message.content;
  } catch (error) {
    console.error('OpenAI Error:', error);
    return '❌ Maaf, AI sedang error. Coba lagi nanti.';
  }
}

/**
 * Handle bot commands
 */
async function handleCommand(message, chatId, sender) {
  const command = message.body.toLowerCase();

  if (command === '/help' || command === '/bantuan') {
    const helpText = `
🤖 *PERINTAH BOT TERSEDIA:*

/help - Tampilkan bantuan
/clear - Hapus riwayat chat
/stats - Lihat statistik
/info - Info tentang bot
/ping - Test koneksi

*Atau cukup kirim pesan untuk chat dengan AI!*
    `;
    await message.reply(helpText);
  }

  else if (command === '/clear') {
    conversationHistory.delete(chatId);
    await message.reply('✅ Riwayat chat dihapus!');
  }

  else if (command === '/stats') {
    const history = conversationHistory.get(chatId) || [];
    const statsText = `
📊 *STATISTIK:*
- Total pesan: ${history.length}
- Pengguna: ${sender}
- Status: ✅ Aktif
    `;
    await message.reply(statsText);
  }

  else if (command === '/info') {
    const infoText = `
ℹ️ *INFO BOT:*
- Bot: WhatsApp AI Assistant
- Powered by: OpenAI GPT-3.5
- Version: 1.0.0
- Status: ✅ Online

Type /help untuk bantuan
    `;
    await message.reply(infoText);
  }

  else if (command === '/ping') {
    await message.reply('🏓 Pong! Bot aktif dan siap melayani.');
  }

  else {
    await message.reply('❌ Command tidak dikenali. Ketik /help untuk bantuan.');
  }
}

/**
 * Split long messages
 */
function splitMessage(text, maxLength) {
  const messages = [];
  let currentMessage = '';

  const lines = text.split('\n');
  
  for (const line of lines) {
    if ((currentMessage + line).length > maxLength) {
      if (currentMessage) messages.push(currentMessage);
      currentMessage = line;
    } else {
      currentMessage += (currentMessage ? '\n' : '') + line;
    }
  }

  if (currentMessage) messages.push(currentMessage);
  return messages.length > 0 ? messages : [text];
}

/**
 * Check if user is on cooldown
 */
function isOnCooldown(chatId) {
  const lastTime = userCooldowns.get(chatId);
  if (!lastTime) return false;
  
  return Date.now() - lastTime < COOLDOWN_TIME;
}

/**
 * Set cooldown for user
 */
function setCooldown(chatId) {
  userCooldowns.set(chatId, Date.now());
}

/**
 * Sleep function
 */
function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// ============================================
// START BOT
// ============================================

console.log('🚀 Memulai WhatsApp AI Bot...\n');
client.initialize();

// Graceful shutdown
process.on('SIGINT', () => {
  console.log('\n👋 Bot sedang shutdown...');
  client.destroy();
  process.exit(0);
});
