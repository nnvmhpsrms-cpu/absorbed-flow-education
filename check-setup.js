// One-off diagnostic: verifies the bot token, that the bot is in the guild,
// and that the required role exists. Run: node --env-file=.env check-setup.js
const API = "https://discord.com/api/v10";
const token = process.env.DISCORD_BOT_TOKEN;
const gid = process.env.GUILD_ID;
const rid = process.env.REQUIRED_ROLE_ID;
const h = { Authorization: `Bot ${token}` };

const g = (p) => fetch(`${API}${p}`, { headers: h });

try {
  const me = await g("/users/@me");
  console.log(`1. Bot token: [${me.status}] ${me.ok ? `valid — bot is "${(await me.json()).username}"` : "INVALID TOKEN"}`);

  const guild = await g(`/guilds/${gid}`);
  if (guild.ok) {
    console.log(`2. Bot in server: [200] yes — "${(await guild.json()).name}"`);
  } else {
    console.log(`2. Bot in server: [${guild.status}] NO — invite the bot to this server (or GUILD_ID is wrong)`);
  }

  const rolesRes = await g(`/guilds/${gid}/roles`);
  if (rolesRes.ok) {
    const roles = await rolesRes.json();
    const match = roles.find((r) => r.id === rid);
    console.log(`3. Required role: ${match ? `found — "${match.name}"` : "NOT FOUND for REQUIRED_ROLE_ID"}`);
    if (!match) console.log(`   roles present: ${roles.map((r) => `${r.name}(${r.id})`).join(", ")}`);
  } else {
    console.log(`3. Required role: [${rolesRes.status}] could not read roles (bot not in server?)`);
  }
} catch (e) {
  console.log("Network/other error:", e.message);
}
