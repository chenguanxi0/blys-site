// blys.site 的同域 Supabase 中转。
// 国内用户只访问 blys.site；Worker 再从 Cloudflare 网络请求 Supabase，
// 避免浏览器直连 *.supabase.co 因网络线路波动而误判为未登录。

const SUPABASE_ORIGIN = "https://ojioiglffglyuellvcex.supabase.co";
const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_rGCr3ILVWQpvpURhctuYQg_K_jC-WHV";
const API_PREFIX = "/api/supabase";
const ALLOWED_PREFIXES = ["/rest/v1/rpc/", "/functions/v1/"];

function isAllowedPath(pathname) {
  return ALLOWED_PREFIXES.some((prefix) => pathname.startsWith(prefix));
}

function jsonError(message, status) {
  return new Response(JSON.stringify({ ok: false, msg: message }), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

async function ideasRpc(name, params) {
  return fetch(SUPABASE_ORIGIN + "/rest/v1/rpc/" + name, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      apikey: SUPABASE_PUBLISHABLE_KEY,
      authorization: "Bearer " + SUPABASE_PUBLISHABLE_KEY,
    },
    body: JSON.stringify(params),
  });
}

async function memberDailyIdeas(request) {
  if (request.method !== "POST") return jsonError("请求方式不支持", 405);
  try {
    const body = await request.json();
    const token = typeof body.p_token === "string" ? body.p_token.trim() : "";
    if (!token) return jsonError("请先登录", 401);
    const profileResponse = await ideasRpc("get_profile", { p_token: token });
    if (!profileResponse.ok) return jsonError("暂时无法验证会员身份", 502);
    const profile = await profileResponse.json();
    if (!profile.ok) return jsonError("请先登录", 401);
    const owner = ["491788533@qq.com", "491788533@gmail.com"].includes(String(profile.email || "").toLowerCase());
    const vip = profile.vip_expire && Date.parse(profile.vip_expire) > Date.now();
    if (!profile.is_admin && !owner && !vip) return jsonError("需要开通会员", 403);

    let response = await ideasRpc("list_daily_ideas_member", { p_token: token });
    if (response.status === 404) {
      const error = await response.clone().json().catch(() => ({}));
      if (error.code === "PGRST202") response = await ideasRpc("list_daily_ideas", {});
    }
    return new Response(response.body, {
      status: response.status,
      headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
    });
  } catch (error) {
    return jsonError("每日思路暂时无法加载", 502);
  }
}

async function proxySupabase(request, url) {
  const upstreamPath = url.pathname.slice(API_PREFIX.length) || "/";
  if (!isAllowedPath(upstreamPath)) {
    return jsonError("unsupported api path", 404);
  }

  const upstreamUrl = new URL(SUPABASE_ORIGIN + upstreamPath);
  upstreamUrl.search = url.search;
  const headers = new Headers(request.headers);
  headers.delete("host");
  headers.delete("cf-connecting-ip");
  headers.delete("x-forwarded-for");
  headers.set("x-blys-proxy", "1");

  try {
    const init = {
      method: request.method,
      headers,
      redirect: "follow",
    };
    if (request.method !== "GET" && request.method !== "HEAD") {
      init.body = request.body;
      init.duplex = "half";
    }
    const upstream = await fetch(upstreamUrl, init);
    const responseHeaders = new Headers(upstream.headers);
    responseHeaders.set("cache-control", "no-store");
    responseHeaders.set("x-content-type-options", "nosniff");
    return new Response(upstream.body, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers: responseHeaders,
    });
  } catch (error) {
    return jsonError("upstream service temporarily unavailable", 502);
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    let rpcPath;
    try {
      rpcPath = decodeURIComponent(url.pathname).replace(/\/+$/, "");
    } catch (error) {
      return jsonError("请求地址无效", 400);
    }
    if (url.pathname.startsWith(API_PREFIX) && rpcPath !== url.pathname.replace(/\/+$/, "")) {
      return jsonError("请求地址无效", 400);
    }
    if (rpcPath === API_PREFIX + "/rest/v1/rpc/list_daily_ideas_member") {
      return memberDailyIdeas(request);
    }
    if (rpcPath === API_PREFIX + "/rest/v1/rpc/list_daily_ideas" ||
        rpcPath === API_PREFIX + "/rest/v1/rpc/get_daily_idea") {
      return jsonError("请通过会员入口查看每日思路", 403);
    }
    if (url.pathname === API_PREFIX || url.pathname.startsWith(API_PREFIX + "/")) {
      return proxySupabase(request, url);
    }
    return env.ASSETS.fetch(request);
  },
};
