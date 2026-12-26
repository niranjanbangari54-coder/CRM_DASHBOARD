// Phase 2F does not expose any billing operation, even if credentials are present.
export default { fetch: async () => new Response(JSON.stringify({error:'Billing disabled in Phase 2F.'}),{status:503,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}}) };
