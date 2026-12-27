/** The description of the hardware addresses, served to signed-in management at /hardware/openapi.json. */

type Method = 'get' | 'post' | 'patch' | 'delete';

const paths: Record<string, Partial<Record<Method, { summary: string; security?: object[] }>>> = {};
const add = (method: Method, path: string, summary: string, publicKey = false) => {
  (paths[path] ??= {})[method] = { summary, ...(publicKey ? { security: [{ apiKey: [] }] } : {}) };
};

const PUBLIC = '/public/v1/hardware';
add('get', `${PUBLIC}/categories`, 'Public categories', true);
add('get', `${PUBLIC}/products`, 'Public products. Query: category (slug), search, page', true);
add('get', `${PUBLIC}/products/{slug}`, 'One public product. price is null when it is "Request a quote"', true);
add('get', `${PUBLIC}/images/{id}`, 'An image of a public product. No key needed');
add('post', `${PUBLIC}/enquiries`, 'Send an enquiry: name, email or phone, message, items; website must be empty', true);

add('get', '/hardware/enquiries', 'List enquiries');
add('post', '/hardware/enquiries', 'Add an enquiry');
add('patch', '/hardware/enquiries/{id}', 'Change an enquiry');
add('get', '/hardware/quotes', 'List quotations');
add('post', '/hardware/quotes', 'Create a quotation');
add('get', '/hardware/quotes/{id}', 'One quotation');
add('patch', '/hardware/quotes/{id}', 'Edit a quotation');
add('post', '/hardware/quotes/{id}/status', 'Mark sent, accepted or rejected');
add('post', '/hardware/quotes/{id}/convert', 'Turn an accepted quotation into an order');
add('get', '/hardware/orders', 'List orders');
add('get', '/hardware/orders/{id}', 'One order with its money, buying, delivery and history');
add('patch', '/hardware/orders/{id}', 'Change assignee, expected date or notes');
add('post', '/hardware/orders/{id}/cancel', 'Cancel an order that has not been invoiced');
add('post', '/hardware/orders/{id}/procurement', 'Record a purchase');
add('post', '/hardware/procurement/{id}/pay', 'Record paying a supplier');
add('post', '/hardware/procurement/{id}/reverse', 'Reverse a purchase entered by mistake');
add('post', '/hardware/orders/{id}/delivery', 'Record a delivery; the final one raises the invoice');
add('post', '/hardware/orders/{id}/proforma', 'Issue a proforma');
add('post', '/hardware/orders/{id}/links', 'Create a payment link');
add('post', '/hardware/orders/{id}/transfers', 'Note a bank transfer to be verified');
add('post', '/hardware/transfers/{id}/verify', 'Verify a transfer and post it');
add('post', '/hardware/transfers/{id}/reject', 'Reject a transfer');
add('post', '/hardware/orders/{id}/credit-notes', 'Credit an invoice');
add('post', '/hardware/orders/{id}/refunds', 'Ask for a refund (the Founder approves)');
add('post', '/hardware/refunds/{id}/paid', 'Record an approved refund as sent');
add('get', '/hardware/documents/{kind}/{id}', 'PDF: quotation, proforma, invoice, credit-note, refund-note, receipt');
add('post', '/hardware/documents/{kind}/{id}/email', 'Email a document');
add('get', '/hardware/overview', 'Headline figures for this month');
add('get', '/hardware/reports', 'Available reports');
add('get', '/hardware/reports/{key}', 'A report. Query: from, to, format=csv|pdf');
add('get', '/hardware/products', 'Catalogue list');
add('post', '/hardware/products', 'Create a product');
add('get', '/hardware/products/{id}', 'One product');
add('patch', '/hardware/products/{id}', 'Edit a product or its price');
add('get', '/hardware/categories', 'Category tree');
add('get', '/hardware/suppliers', 'Suppliers');
add('get', '/hardware/api-clients', 'Website API keys');

export const openapi = {
  openapi: '3.0.3',
  info: {
    title: 'NexCove Ledger: hardware',
    version: '1.0.0',
    description:
      'Addresses under /public use an X-API-Key header. All others need a signed-in session, and the API enforces the role on each.',
  },
  components: {
    securitySchemes: {
      apiKey: { type: 'apiKey', in: 'header', name: 'X-API-Key' },
      session: { type: 'apiKey', in: 'cookie', name: 'nc_token' },
    },
  },
  security: [{ session: [] }],
  paths,
};
