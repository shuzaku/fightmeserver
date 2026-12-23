const net = require('node:net');

// Who is really calling. Fly's proxy sets Fly-Client-IP to whoever connected to
// it, and callers can't forge that. For the public site that is Cloudflare, so
// only then is Cloudflare's CF-Connecting-IP header believed; anyone else could
// send it with made-up addresses to dodge the limits.
//
// https://www.cloudflare.com/ips/ - if this list goes stale, visitors arriving
// through a new range would share one limit, so check it if 429s look wrong.
const CLOUDFLARE = [
    '173.245.48.0/20', '103.21.244.0/22', '103.22.200.0/22', '103.31.4.0/22',
    '141.101.64.0/18', '108.162.192.0/18', '190.93.240.0/20', '188.114.96.0/20',
    '197.234.240.0/22', '198.41.128.0/17', '162.158.0.0/15', '104.16.0.0/13',
    '104.24.0.0/14', '172.64.0.0/13', '131.0.72.0/22',
    '2400:cb00::/32', '2606:4700::/32', '2803:f800::/32', '2405:b500::/32',
    '2405:8100::/32', '2a06:98c0::/29', '2c0f:f248::/32',
];
const cloudflare = new net.BlockList();
CLOUDFLARE.forEach((range) => {
    const [address, bits] = range.split('/');
    cloudflare.addSubnet(address, Number(bits), net.isIPv6(address) ? 'ipv6' : 'ipv4');
});

const isCloudflare = (ip) => cloudflare.check(ip, net.isIPv6(ip) ? 'ipv6' : 'ipv4');

function clientIp(req) {
    const direct = req.headers['fly-client-ip'];
    if (!net.isIP(direct || '')) return req.socket.remoteAddress || 'unknown';
    const visitor = req.headers['cf-connecting-ip'];
    return isCloudflare(direct) && net.isIP(visitor || '') ? visitor : direct;
}

module.exports = clientIp;
