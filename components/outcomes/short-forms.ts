/** Short forms of the trade, kept as they were sent: "Dast" and "Tcp" would be wrong. */
export const SHORT = /^(api|aws|cis|cve|cwe|dast|dns|ftp|gcp|http|https|iam|icmp|idor|jwt|ldap|mfa|osv|rce|rdp|sast|sbom|sca|sdk|smb|sql|sqli|ssh|sso|ssrf|ssl|tcp|tls|udp|url|vpn|waf|xml|xss|xxe)$/;

/** Field names (no app's id) a tool may give the device its rules are on, the plainest first. */
export const DEVICE = "firewall gateway device layer".split(" ");
