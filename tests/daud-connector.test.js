import test from "node:test";
import assert from "node:assert/strict";
import handler from "../api/daud-connector.js";

function response() {
  return { statusCode: 200, headers: {}, setHeader(k,v){this.headers[k]=v;}, status(n){this.statusCode=n;return this;}, json(v){this.body=v;return this;} };
}

test("EDUNEXA adapter rejects non-POST requests", async () => {
  const res=response(); await handler({method:"GET",headers:{}},res);
  assert.equal(res.statusCode,405);
});

test("EDUNEXA adapter rejects unsupported capabilities", async () => {
  Object.assign(process.env,{DAUD_BASE_URL:"https://daud-staging.onrender.com",DAUD_SITE_ID:"edunexa-site",DAUD_CONNECTOR_KEY_ID:"key-1"});
  const res=response(); await handler({method:"POST",headers:{"x-daud-key-id":"key-1"},body:{capability:"management:write"}},res);
  assert.equal(res.statusCode,403);
});

test("EDUNEXA adapter forwards the signed decision and returns only a minimal overview", async () => {
  Object.assign(process.env,{DAUD_BASE_URL:"https://daud-staging.onrender.com",DAUD_SITE_ID:"edunexa-site",DAUD_CONNECTOR_KEY_ID:"key-1"});
  const original=global.fetch; let request;
  global.fetch=async(url,options)=>{request={url,options};return {ok:true,status:200,json:async()=>({authorized:true,permitted:true,siteId:"edunexa-site",capability:"overview:read"})};};
  try {
    const headers={"x-daud-key-id":"key-1","x-daud-timestamp":String(Math.floor(Date.now()/1000)),"x-daud-nonce":"0123456789abcdef","x-daud-signature":"a".repeat(64)};
    const res=response(); await handler({method:"POST",headers,body:{capability:"overview:read"}},res);
    assert.equal(res.statusCode,200); assert.equal(res.body.data.service,"EDUNEXA");
    assert.equal(request.options.headers["x-daud-signature"],headers["x-daud-signature"]);
    assert.equal(request.options.method,"POST");
  } finally { global.fetch=original; }
});

test("EDUNEXA adapter fails closed when DAUD denies the capability", async () => {
  Object.assign(process.env,{DAUD_BASE_URL:"https://daud-staging.onrender.com",DAUD_SITE_ID:"edunexa-site",DAUD_CONNECTOR_KEY_ID:"key-1"});
  const original=global.fetch; global.fetch=async()=>({ok:false,status:403,json:async()=>({error:"denied"})});
  try { const headers={"x-daud-key-id":"key-1","x-daud-timestamp":String(Math.floor(Date.now()/1000)),"x-daud-nonce":"0123456789abcdef","x-daud-signature":"b".repeat(64)}; const res=response(); await handler({method:"POST",headers,body:{capability:"health:read"}},res); assert.equal(res.statusCode,403); }
  finally { global.fetch=original; }
});

test("EDUNEXA adapter completes a signed handshake without releasing unapproved data", async () => {
  Object.assign(process.env,{DAUD_BASE_URL:"https://daud-staging.onrender.com",DAUD_SITE_ID:"edunexa-site",DAUD_CONNECTOR_KEY_ID:"key-1"});
  const original=global.fetch; global.fetch=async()=>({ok:true,status:200,json:async()=>({authorized:true,permitted:false,siteId:"edunexa-site",capability:"overview:read"})});
  try { const headers={"x-daud-key-id":"key-1","x-daud-timestamp":String(Math.floor(Date.now()/1000)),"x-daud-nonce":"0123456789abcdef","x-daud-signature":"c".repeat(64)}; const res=response(); await handler({method:"POST",headers,body:{capability:"overview:read"}},res); assert.equal(res.statusCode,200); assert.equal(res.body.authorized,true); assert.equal(res.body.permitted,false); assert.equal(res.body.data,null); }
  finally { global.fetch=original; }
});
