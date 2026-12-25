import sandbox from '../server/paypal-sandbox.cjs';
// Disabled by default, and always disabled in production.
const handler=sandbox.createHandler();
export default { fetch: handler };
