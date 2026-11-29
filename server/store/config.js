// Storefront branding + settings — a small JSON singleton (not in the DB, since
// it's one editable record). The admin panel writes it; every store page and the
// reader read it to apply the publisher's name, page title, logo and loan terms.

const path = require('path');
const fs = require('fs');

const FILE = path.join(__dirname, 'data', 'store-config.json');

const DEFAULTS = {
    storeName: 'Reader Store',
    pageTitle: 'Reader Store',
    tagline: 'Rent or buy — read anywhere.',
    logoPath: '/store-static/logo-placeholder.svg', // admin uploads to replace
    currency: '$',
    loanDays: 14,
    rentalLimit: 5,
};

function getConfig() {
    try {
        return { ...DEFAULTS, ...JSON.parse(fs.readFileSync(FILE, 'utf-8')) };
    } catch {
        return { ...DEFAULTS };
    }
}

function saveConfig(patch = {}) {
    const next = { ...getConfig(), ...patch };
    // Keep numbers sane
    next.loanDays = Math.max(1, parseInt(next.loanDays, 10) || DEFAULTS.loanDays);
    next.rentalLimit = Math.max(1, parseInt(next.rentalLimit, 10) || DEFAULTS.rentalLimit);
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    fs.writeFileSync(FILE, JSON.stringify(next, null, 2));
    return next;
}

module.exports = { getConfig, saveConfig, DEFAULTS };
