// Asks for the shared password before Netlify sends any page of this site.
// The password is the FORM_PASSWORD environment variable in Netlify; it is
// never stored in this (public) repository.

const COOKIE = "hycare_referral";
const HOURS = 12;
const enc = new TextEncoder();

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");

async function sign(password, text) {
  const key = await crypto.subtle.importKey("raw", enc.encode(password), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", key, enc.encode(text)));
}

// Both sides are fixed-length signatures, so timing reveals nothing useful.
function same(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// Signed with the password itself, so changing the password signs everyone out.
async function signedIn(request, password) {
  const found = (request.headers.get("cookie") || "").match(new RegExp(`(?:^|;\\s*)${COOKIE}=(\\d+)\\.([0-9a-f]{64})(?:;|$)`));
  if (!found || Number(found[1]) < Date.now()) return false;
  return same(found[2], await sign(password, `session:${found[1]}`));
}

function page(status, message, showForm = true) {
  const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>HyCare Referral Form</title>
<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">
<style>
:root{--bg:#f6f3f9;--card:#fff;--ink:#1d1a26;--mut:#6b6577;--pur:#7a4a9c;--navy:#20105d;--line:#d9d1e3;--err:#a3203a}
@media(prefers-color-scheme:dark){:root{--bg:#17131f;--card:#211b2e;--ink:#eee9f6;--mut:#a79fb8;--line:#3a3150;--navy:#cfc3f5;--err:#ff9db0}}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:grid;place-items:center;padding:16px;background:var(--bg);color:var(--ink);font:16px/1.45 system-ui,Segoe UI,Arial,sans-serif}
main{width:100%;max-width:380px;background:var(--card);border:1px solid var(--line);border-top:5px solid var(--pur);border-radius:10px;padding:24px}
h1{margin:0 0 4px;font-size:22px;color:var(--navy)}p{margin:0 0 18px;color:var(--mut)}
label{display:block;margin-bottom:4px;font-size:14px}
input[type=password],input[type=text]{width:100%;padding:11px;font:inherit;color:var(--ink);background:var(--bg);border:1px solid var(--line);border-radius:6px}
.show{display:flex;align-items:center;gap:8px;margin:12px 0 18px}.show input{width:18px;height:18px;accent-color:var(--pur)}
button{width:100%;padding:12px;font:inherit;font-weight:600;color:#fff;background:#7a4a9c;border:0;border-radius:6px;cursor:pointer}
:focus-visible{outline:3px solid var(--pur);outline-offset:2px}
.err{color:var(--err);font-weight:600}
</style></head><body><main><h1>HyCare Referral Form</h1>
${message ? `<p class="err" role="alert">${message}</p>` : "<p>Enter the password to open the form.</p>"}
${showForm ? `<form method="post" action="/"><label for="p">Password</label>
<input id="p" name="password" type="password" autocomplete="current-password" required autofocus>
<label class="show"><input type="checkbox" onchange="document.getElementById('p').type=this.checked?'text':'password'">Show password</label>
<button>Open form</button></form>` : ""}
</main></body></html>`;
  return new Response(html, {
    status,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-frame-options": "DENY", "referrer-policy": "same-origin" },
  });
}

export default async (request, context) => {
  const password = Netlify.env.get("FORM_PASSWORD");
  // No password set: stay closed rather than quietly opening the form to everyone.
  if (!password) return page(503, "This form is not available yet. Its password has not been set up.", false);

  if (request.method === "POST") {
    let typed = "";
    try {
      typed = String((await request.formData()).get("password") ?? "");
    } catch { /* not a form post: treated as a wrong password */ }
    if (!typed || !same(await sign(password, "check"), await sign(typed, "check"))) {
      return page(401, "That password is not right. Please try again.");
    }
    const expires = Date.now() + HOURS * 3600_000;
    return new Response(null, {
      status: 303,
      headers: {
        location: "/",
        "cache-control": "no-store",
        "set-cookie": `${COOKIE}=${expires}.${await sign(password, `session:${expires}`)}; Path=/; Max-Age=${HOURS * 3600}; HttpOnly; Secure; SameSite=Lax`,
      },
    });
  }

  if (!(await signedIn(request, password))) return page(401, "");

  const upstream = await context.next();
  const response = new Response(upstream.body, upstream);
  response.headers.set("cache-control", "private, no-store");
  return response;
};

export const config = {
  path: "/*",
  // Slows down password guessing: 60 requests a minute from one address.
  rateLimit: { windowLimit: 60, windowSize: 60, aggregateBy: ["ip", "domain"] },
};
