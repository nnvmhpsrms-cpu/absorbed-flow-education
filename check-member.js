// Shows a specific member's roles. Run: node --env-file=.env check-member.js <userId>
const API = "https://discord.com/api/v10";
const token = process.env.DISCORD_BOT_TOKEN;
const gid = process.env.GUILD_ID;
const rid = process.env.REQUIRED_ROLE_ID;
const userId = process.argv[2];
const h = { Authorization: `Bot ${token}` };

const rolesRes = await fetch(`${API}/guilds/${gid}/roles`, { headers: h });
const roles = rolesRes.ok ? await rolesRes.json() : [];
const nameOf = (id) => (roles.find((r) => r.id === id) || {}).name || id;

const mRes = await fetch(`${API}/guilds/${gid}/members/${userId}`, { headers: h });
if (!mRes.ok) {
  console.log(`member fetch failed [${mRes.status}] — not in server?`);
} else {
  const m = await mRes.json();
  console.log(`Member: ${m.user?.global_name || m.user?.username} (${userId})`);
  console.log(`Required role: "${nameOf(rid)}" (${rid})`);
  console.log(`Has required role? ${m.roles.includes(rid) ? "YES" : "NO"}`);
  console.log(`Their roles: ${m.roles.length ? m.roles.map((id) => `${nameOf(id)}(${id})`).join(", ") : "(none)"}`);
}
