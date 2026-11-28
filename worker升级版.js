export default {
// HTTP 入口：面板 API + 手动触发
async fetch(req, env, ctx) {
const url = new URL(req.url);

// CORS 预检
if (req.method === "OPTIONS") {
return new Response(null, {
status: 204,
headers: corsHeaders(),
});
}

// ===== 0. 后台页面：打开域名就是登录页 =====
if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/admin" || url.pathname === "/panel")) {
return new Response(PANEL_HTML, {
headers: { "Content-Type": "text/html;charset=utf-8"},
});
}

// ===== 1. 登录接口 =====
if (url.pathname === "/api/login" && req.method === "POST") {
const body = await req.json();
const password = body.password || "";

if (!env.ADMIN_PASSWORD) {
return withCORS(
new Response("ADMIN_PASSWORD not set", { status: 500})
);
}

if (password!== env.ADMIN_PASSWORD) {
return withCORS(
Response.json({ ok: false, msg: "密码错误"}, { status: 401})
);
}

const token = crypto.randomUUID();
await env.KV_CONFIG.put(`session:${token}`, "1", {
expirationTtl: 60 * 60 * 24 * 7, // 7 天
});

return withCORS(Response.json({ ok: true, token}));
}

// ===== 2. 读取配置（需要登录） =====
if (url.pathname === "/api/config" && req.method === "GET") {
const authed = await checkAuth(req, env);
if (!authed.ok) return authed.resp;

const json = await env.KV_CONFIG.get("config", { type: "json"});
return withCORS(Response.json(json || {}));
}

// ===== 3. 保存配置（需要登录） =====
if (url.pathname === "/api/config" && req.method === "POST") {
const authed = await checkAuth(req, env);
if (!authed.ok) return authed.resp;

const body = await req.json();
await env.KV_CONFIG.put("config", JSON.stringify(body));
return withCORS(Response.json({ ok: true}));
}

// ===== 4. 手动触发抓取（调试用） =====
if (url.pathname === "/run") {
await handleBot(env);
return withCORS(new Response("OK"));
}

return withCORS(new Response("ok"));
},

// Cron 触发
async scheduled(event, env, ctx) {
ctx.waitUntil(handleBot(env));
},
};

/* ----------------- 后台页面 ----------------- */

const PANEL_HTML = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>LowEndTalk 推送后台</title>
<style>
body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"PingFang SC","Microsoft YaHei",sans-serif;background:#f2f3f5;margin:0;padding:24px;color:#1f2329}
.card{max-width:640px;margin:0 auto;background:#fff;border-radius:12px;padding:24px;box-shadow:0 2px 12px rgba(0,0,0,.08)}
h1{font-size:20px;margin:0 0 4px}
.sub{color:#666;font-size:13px;margin:0 0 20px}
label{display:block;font-size:14px;font-weight:600;margin:16px 0 6px}
input[type=text],input[type=password],textarea{width:100%;box-sizing:border-box;padding:10px 12px;border:1px solid #d0d3d8;border-radius:8px;font-size:14px}
textarea{min-height:90px;resize:vertical}
.row{display:flex;align-items:center;gap:8px;margin-top:16px}
.row input{width:auto}
.hint{color:#888;font-size:12px;font-weight:400;margin-left:6px}
button{margin-top:20px;padding:10px 18px;border:0;border-radius:8px;background:#0f6fff;color:#fff;font-size:14px;cursor:pointer}
button.secondary{background:#eef0f3;color:#1f2329;margin-left:8px}
button:disabled{opacity:.6;cursor:wait}
.msg{margin-top:12px;font-size:13px;color:#c00;min-height:18px}
.msg.ok{color:#0a7d2c}
</style>
</head>
<body>
<div class="card">
<h1>LowEndTalk 推送后台</h1>
<p class="sub">登录后可改关键词过滤和 AI 过滤，保存后即时生效。</p>

<div id="loginBox">
<label>管理员密码</label>
<input type="password" id="pw" placeholder="输入 ADMIN_PASSWORD" autocomplete="current-password">
<button id="loginBtn" type="button">登录</button>
<div class="msg" id="loginMsg"></div>
</div>

<div id="panelBox" style="display:none">
<label class="row"><input type="checkbox" id="enable_keyword"> 启用关键词过滤</label>
<label>关键词规则 <span class="hint">逗号分组 OR，组内 + 为 AND，例如：出,收,促销+低价</span></label>
<input type="text" id="keywords" placeholder="出,收,促销+低价">

<label class="row"><input type="checkbox" id="enable_ai"> 启用 AI 过滤</label>
<label>Cloudflare 账号 ID</label>
<input type="text" id="cf_account" placeholder="cf_account">
<label>Cloudflare API Token</label>
<input type="password" id="cf_token" placeholder="cf_token">
<label>AI 模型</label>
<input type="text" id="ai_model" placeholder="例如 @cf/meta/llama-3-8b-instruct">
<label>AI 提示词</label>
<textarea id="ns_prompt" placeholder="判断这条帖子是否值得推送，值得返回 true，否则返回 false"></textarea>

<button id="saveBtn" type="button">保存配置</button>
<button id="runBtn" class="secondary" type="button">手动触发一次抓取</button>
<button id="logoutBtn" class="secondary" type="button">退出登录</button>
<div class="msg" id="saveMsg"></div>
</div>
</div>

<script>
var token = localStorage.getItem("lowendtalk_token") || "";
var loginBox = document.getElementById("loginBox");
var panelBox = document.getElementById("panelBox");

function showMsg(id, text, ok) {
var el = document.getElementById(id);
el.textContent = text;
el.className = "msg" + (ok? " ok": "");
}
function showPanel() {
loginBox.style.display = "none";
panelBox.style.display = "block";
}
function showLogin() {
loginBox.style.display = "block";
panelBox.style.display = "none";
}

function loadConfig() {
return fetch("/api/config", { headers: { "Authorization": "Bearer " + token}})
.then(function(r) {
if (r.status === 401) { token = ""; localStorage.removeItem("lowendtalk_token"); showLogin(); showMsg("loginMsg", "登录已过期，请重新登录"); return null;}
return r.json();
})
.then(function(cfg) {
if (!cfg) return;
document.getElementById("enable_keyword").checked =!!cfg.enable_keyword;
document.getElementById("keywords").value = cfg.keywords || "";
document.getElementById("enable_ai").checked =!!cfg.enable_ai;
document.getElementById("cf_account").value = cfg.cf_account || "";
document.getElementById("cf_token").value = cfg.cf_token || "";
document.getElementById("ai_model").value = cfg.ai_model || "";
document.getElementById("ns_prompt").value = cfg.ns_prompt || "";
showPanel();
})
.catch(function() { showMsg("saveMsg", "读取配置失败，请刷新重试");});
}

document.getElementById("loginBtn").addEventListener("click", function() {
var pw = document.getElementById("pw").value;
if (!pw) { showMsg("loginMsg", "请先输入密码"); return;}
var btn = document.getElementById("loginBtn");
btn.disabled = true;
fetch("/api/login", { method: "POST", headers: { "Content-Type": "application/json"}, body: JSON.stringify({ password: pw})})
.then(function(r) { return r.json().then(function(d) { return { status: r.status, data: d};});})
.then(function(res) {
btn.disabled = false;
if (res.status!== 200 ||!res.data.ok) { showMsg("loginMsg", (res.data && res.data.msg) || "登录失败"); return;}
token = res.data.token;
localStorage.setItem("lowendtalk_token", token);
showMsg("loginMsg", "");
loadConfig();
})
.catch(function() { btn.disabled = false; showMsg("loginMsg", "请求失败，请检查网络后重试");});
});
document.getElementById("pw").addEventListener("keydown", function(e) {
if (e.key === "Enter") { document.getElementById("loginBtn").click();}
});

document.getElementById("saveBtn").addEventListener("click", function() {
var cfg = {
enable_keyword: document.getElementById("enable_keyword").checked,
keywords: document.getElementById("keywords").value,
enable_ai: document.getElementById("enable_ai").checked,
cf_account: document.getElementById("cf_account").value,
cf_token: document.getElementById("cf_token").value,
ai_model: document.getElementById("ai_model").value,
ns_prompt: document.getElementById("ns_prompt").value
};
var btn = document.getElementById("saveBtn");
btn.disabled = true;
fetch("/api/config", { method: "POST", headers: { "Content-Type": "application/json", "Authorization": "Bearer " + token}, body: JSON.stringify(cfg)})
.then(function(r) {
btn.disabled = false;
if (r.status === 401) { token = ""; localStorage.removeItem("lowendtalk_token"); showLogin(); showMsg("loginMsg", "登录已过期，请重新登录"); return;}
if (!r.ok) { showMsg("saveMsg", "保存失败，状态码 " + r.status); return;}
showMsg("saveMsg", "已保存", true);
})
.catch(function() { btn.disabled = false; showMsg("saveMsg", "保存失败，请重试");});
});

document.getElementById("runBtn").addEventListener("click", function() {
var btn = document.getElementById("runBtn");
btn.disabled = true;
fetch("/run")
.then(function() { btn.disabled = false; showMsg("saveMsg", "已触发一次抓取，去 Telegram 频道看有没有新帖", true);})
.catch(function() { btn.disabled = false; showMsg("saveMsg", "触发失败，请重试");});
});

document.getElementById("logoutBtn").addEventListener("click", function() {
token = "";
localStorage.removeItem("lowendtalk_token");
document.getElementById("pw").value = "";
showLogin();
});

if (token) { loadConfig();}
</script>
</body>
</html>`;

/* ----------------- CORS 辅助 ----------------- */

function corsHeaders() {
return {
// 如果以后换成你自己的域名，可以改成 https://panel.xxx.com
"Access-Control-Allow-Origin": "*",
"Access-Control-Allow-Methods": "GET,POST,OPTIONS",
"Access-Control-Allow-Headers": "Content-Type, Authorization",
};
}

function withCORS(resp) {
const headers = new Headers(resp.headers);
const extra = corsHeaders();
for (const k in extra) headers.set(k, extra[k]);
return new Response(resp.body, {
status: resp.status,
statusText: resp.statusText,
headers,
});
}

/* ----------------- 登录校验 ----------------- */

async function checkAuth(req, env) {
const auth = req.headers.get("Authorization") || "";
if (!auth.startsWith("Bearer ")) {
return {
ok: false,
resp: withCORS(new Response("Unauthorized", { status: 401})),
};
}

const token = auth.substring("Bearer ".length).trim();
if (!token) {
return {
ok: false,
resp: withCORS(new Response("Unauthorized", { status: 401})),
};
}

const exists = await env.KV_CONFIG.get(`session:${token}`);
if (!exists) {
return {
ok: false,
resp: withCORS(new Response("Unauthorized", { status: 401})),
};
}

return { ok: true};
}

/* ----------------- 推送主逻辑 ----------------- */

async function handleBot(env) {
const config = (await env.KV_CONFIG.get("config", { type: "json"})) || {};

const enableKeyword =!!config.enable_keyword;
const keywordRule = config.keywords || "";
const enableAI =!!config.enable_ai;

const FEEDS = [
"https://lowendtalk.com/discussions/feed.rss",
// 需要的话可以再加其他分类：
// "https://lowendtalk.com/categories/offers/feed.rss",
];

const keywordGroups = buildKeywordGroups(keywordRule); // [[出],[促销,低价],...]

for (const feedUrl of FEEDS) {
try {
const resp = await fetch(feedUrl, {
headers: { "User-Agent": "Cloudflare-Worker-LowEndTalk-TGBot"},
});
if (!resp.ok) {
console.error("fetch feed failed", feedUrl, resp.status);
continue;
}

const xmlText = await resp.text();
const items = parseRssItems(xmlText);

for (const item of items) {
const postId = item.link || item.guid || item.title;
if (!postId) continue;

// 去重
const seen = await env.KV_CONFIG.get(`post:${postId}`);
if (seen) continue;

const textForMatch = `${item.title} ${item.description}`.toLowerCase();

// 关键词过滤：逗号分组 OR，组内 + 为 AND
if (enableKeyword && keywordGroups.length > 0) {
const hit = keywordGroups.some((group) =>
group.every((kw) => textForMatch.includes(kw))
);
if (!hit) continue;
}

// AI 过滤（可选）
if (enableAI) {
const pass = await aiFilter(env, config, item);
if (!pass) continue;
}

// 发送到 Telegram
const ok = await sendToTelegram(env, item);
if (ok) {
await env.KV_CONFIG.put(`post:${postId}`, "1", {
expirationTtl: 60 * 60 * 24 * 7,
});
}
}
} catch (e) {
console.error("handle feed error", feedUrl, e);
}
}
}

/* ----------------- 关键词解析 ----------------- */
// 规则：
// 出,收,促销+低价
// => [ ["出"], ["收"], ["促销","低价"]]
function buildKeywordGroups(rule) {
if (!rule) return [];
return rule
.split(",")
.map((g) => g.trim())
.filter(Boolean)
.map((g) =>
g
.split("+")
.map((w) => w.trim().toLowerCase())
.filter(Boolean)
)
.filter((group) => group.length > 0);
}

/* ----------------- RSS 解析 ----------------- */

function parseRssItems(xmlText) {
const items = [];
const itemRegex = /<item\b[\s\S]*?<\/item>/gi;
const matches = xmlText.match(itemRegex) || [];
for (const block of matches) {
const title = extractTag(block, "title");
const link = extractTag(block, "link");
const description = extractTag(block, "description");
const pubDate = extractTag(block, "pubDate");
const guid = extractTag(block, "guid");
items.push({ title, link, description, pubDate, guid});
}
return items;
}

function extractTag(block, tag) {
const regex = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, "i");
const match = block.match(regex);
if (!match) return "";
return match[1]
.replace(/<!\[CDATA\[/g, "")
.replace(/\]\]>/g, "")
.trim();
}

/* ----------------- TG 推送（NodeSeek 风格精简版） ----------------- */

async function sendToTelegram(env, item) {
const botToken = env.BOT_TOKEN;
const chatId = env.CHANNEL_ID;

if (!botToken ||!chatId) {
console.error("BOT_TOKEN or CHANNEL_ID not set");
return false;
}

const apiUrl = `https://api.telegram.org/bot${botToken}/sendMessage`;

const title = item.title || "No title";
const pubDate = item.pubDate || "";
const link = item.link || "";

// 尽量贴近 NodeSeek 推送：上面几行说明，下面网页卡片展示正文
const text =
`🔔 <b>LowEndTalk 新帖子</b>\n\n` +
`${escapeHtml(title)}\n` +
(pubDate? `${escapeHtml(pubDate)}\n`: "") +
(link? `<a href="${escapeHtml(link)}">打开帖子</a>`: "");

const payload = {
chat_id: chatId,
text,
parse_mode: "HTML",
disable_web_page_preview: false, // 打开网页卡片预览
};

const resp = await fetch(apiUrl, {
method: "POST",
headers: { "Content-Type": "application/json"},
body: JSON.stringify(payload),
});

if (!resp.ok) {
const body = await resp.text();
console.error("Telegram send failed", resp.status, body);
return false;
}
return true;
}

// HTML 转义，避免标题 / 链接里的特殊字符破坏格式
function escapeHtml(text) {
if (!text) return "";
return text
.replace(/&/g, "&amp;")
.replace(/</g, "&lt;")
.replace(/>/g, "&gt;");
}

// 下面两个工具函数 AI/其他地方会用到，先保留
function stripHtml(html) {
return html.replace(/<[^>]*>/g, " ");
}

function truncate(str, maxLen) {
if (str.length <= maxLen) return str;
return str.slice(0, maxLen - 3) + "...";
}

/* ----------------- AI 过滤（可选） ----------------- */

async function aiFilter(env, config, item) {
const accountId = config.cf_account;
const token = config.cf_token;
const model = config.ai_model;
const prompt = config.ns_prompt;

// 配置不全就直接放行
if (!accountId ||!token ||!model ||!prompt) return true;

try {
const url = `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/${encodeURIComponent(
model
)}`;

const content = `标题：${item.title}\n\n内容：${stripHtml(
item.description || ""
)}\n\n请根据提示词判断。`;

const payload = {
messages: [
{ role: "system", content: prompt},
{ role: "user", content},
],
};

const resp = await fetch(url, {
method: "POST",
headers: {
Authorization: `Bearer ${token}`,
"Content-Type": "application/json",
},
body: JSON.stringify(payload),
});

if (!resp.ok) {
console.error("AI filter failed", resp.status, await resp.text());
return true; // AI 调不通就直接放行，避免漏
}

const data = await resp.json();
const text = (
data.result?.response ||
data.result?.output ||
""
)
.toString()
.toLowerCase();

if (text.includes("true")) return true;
if (text.includes("false")) return false;
return true;
} catch (e) {
console.error("AI filter error", e);
return true;
}
}
