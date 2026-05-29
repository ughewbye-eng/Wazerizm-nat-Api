const express = require('express');
const { TelegramClient } = require('telegram');
const { StringSession } = require('telegram/sessions');
const { Api } = require('telegram');
const fs = require('fs');

const app = express();
app.use(express.json());

const sessionFile = './session.txt';
let userClient = null;
let botClient = null;
let lastMessage = {};

function saveSession(sessionStr) {
    fs.writeFileSync(sessionFile, sessionStr);
}

function loadSession() {
    try {
        if (fs.existsSync(sessionFile)) {
            return fs.readFileSync(sessionFile, 'utf-8');
        }
    } catch(e) {}
    return '';
}

async function sleep(ms) {
    return new Promise(r => setTimeout(r, ms));
}

async function createUserClient() {
    const session = new StringSession(loadSession());
    const client = new TelegramClient(session, 2040, 'b18441a1ff607e10a989891a5462e627', {
        connectionRetries: Infinity,
        retryDelay: 1,
        floodSleepThreshold: 0,
        deviceModel: 'iPhone 15 Pro',
        systemVersion: '17.0',
        appVersion: '10.0',
        maxRetries: Infinity
    });
    await client.connect();
    return client;
}

async function createBotClient(token) {
    const client = new TelegramClient(new StringSession(''), 2040, 'b18441a1ff607e10a989891a5462e627', {
        connectionRetries: Infinity,
        retryDelay: 1,
        floodSleepThreshold: 0,
        maxRetries: Infinity
    });
    await client.connect();
    await client.start({ botAuthToken: token });
    return client;
}

async function sendWithTyping(clientObj, targetId, message, isUser = true) {
    try {
        if (isUser) {
            await clientObj.invoke(new Api.messages.SetTyping({
                peer: targetId,
                action: new Api.SendMessageTypingAction()
            }));
            await sleep(Math.random() * 300 + 150);
        }
        await clientObj.sendMessage(targetId, { message: message });
        return true;
    } catch(e) {
        return false;
    }
}

async function getUserClient() {
    if (userClient && userClient.connected) return userClient;
    try {
        if (userClient) await userClient.disconnect();
        userClient = await createUserClient();
        return userClient;
    } catch(e) {
        return null;
    }
}

async function getBotClient(token) {
    if (botClient && botClient.connected && botClient.token === token) return botClient;
    try {
        if (botClient) await botClient.disconnect();
        botClient = await createBotClient(token);
        botClient.token = token;
        return botClient;
    } catch(e) {
        return null;
    }
}

app.post('/send-code', async (req, res) => {
    const { phone } = req.body;
    if (!phone) return res.json({ ok: false, error: 'phone gerekli' });
    try {
        const client = await getUserClient();
        const result = await client.sendCode({
            apiId: 2040,
            apiHash: 'b18441a1ff607e10a989891a5462e627',
            phoneNumber: phone
        });
        lastMessage.phoneCodeHash = result.phoneCodeHash;
        res.json({ ok: true, phoneCodeHash: result.phoneCodeHash });
    } catch(e) {
        res.json({ ok: false, error: e.message });
    }
});

app.post('/login-user', async (req, res) => {
    const { phone, code, phoneCodeHash } = req.body;
    if (!phone || !code) return res.json({ ok: false, error: 'phone ve code gerekli' });
    try {
        const client = await getUserClient();
        await client.signIn({
            phoneNumber: phone,
            phoneCode: code,
            phoneCodeHash: phoneCodeHash || lastMessage.phoneCodeHash
        });
        saveSession(client.session.save());
        res.json({ ok: true, message: 'Giris tamam' });
    } catch(e) {
        res.json({ ok: false, error: e.message });
    }
});

app.post('/send-user', async (req, res) => {
    const { message, to, typing } = req.body;
    if (!message) return res.json({ ok: false, error: 'message gerekli' });
    try {
        const client = await getUserClient();
        const auth = await client.checkAuthorization();
        if (!auth) return res.json({ ok: false, error: 'Once /login-user ile giris yapin' });
        
        let target = to;
        if (!target) {
            const me = await client.getMe();
            target = me.id;
        }
        
        const useTyping = typing !== false;
        await sendWithTyping(client, target, message, useTyping);
        res.json({ ok: true, sent: message, to: target, typing: useTyping });
    } catch(e) {
        userClient = null;
        res.json({ ok: false, error: e.message });
    }
});

app.post('/send-bot', async (req, res) => {
    const { message, to, botToken, typing } = req.body;
    if (!message || !botToken || !to) {
        return res.json({ ok: false, error: 'message, botToken ve to gerekli' });
    }
    try {
        const client = await getBotClient(botToken);
        if (!client) return res.json({ ok: false, error: 'Bot baglanamadi' });
        
        const useTyping = typing !== false;
        if (useTyping) {
            await client.invoke(new Api.messages.SetTyping({
                peer: to,
                action: new Api.SendMessageTypingAction()
            }));
            await sleep(Math.random() * 200 + 100);
        }
        
        await client.sendMessage(to, { message: message });
        res.json({ ok: true, sent: message, to: to, bot: true });
    } catch(e) {
        botClient = null;
        res.json({ ok: false, error: e.message });
    }
});

app.get('/status', async (req, res) => {
    let userAuth = false, userConnected = false, botConnected = false;
    try {
        const uc = await getUserClient();
        userConnected = !!(uc && uc.connected);
        if (userConnected) userAuth = await uc.checkAuthorization();
    } catch(e) {}
    try {
        botConnected = !!(botClient && botClient.connected);
    } catch(e) {}
    res.json({ 
        user: { connected: userConnected, authorized: userAuth },
        bot: { connected: botConnected }
    });
});

app.get('/health', (req, res) => {
    res.json({ ok: true, alive: true, uptime: process.uptime() });
});

app.post('/reset', async (req, res) => {
    try {
        if (userClient) await userClient.disconnect();
        if (botClient) await botClient.disconnect();
        userClient = null;
        botClient = null;
        res.json({ ok: true, message: 'Reset tamam' });
    } catch(e) {
        res.json({ ok: false });
    }
});

const PORT = process.env.PORT || 8080;
const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`API ${PORT} calisiyor - 1 dakikada bir ping atar, asla durmaz`);
});

async function selfPing() {
    const url = `http://localhost:${PORT}/health`;
    while (true) {
        try {
            const http = require('http');
            http.get(url);
        } catch(e) {}
        await sleep(60000);
    }
}

selfPing();

setInterval(async () => {
    try {
        if (userClient && !userClient.connected) userClient = null;
        if (botClient && !botClient.connected) botClient = null;
    } catch(e) {}
}, 15000);

process.on('uncaughtException', () => {});
process.on('unhandledRejection', () => {});