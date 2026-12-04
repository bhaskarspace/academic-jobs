# Extra CA certificates

Some hosts send an incomplete certificate chain, so Node fails with
`UNABLE_TO_VERIFY_LEAF_SIGNATURE` or `UNABLE_TO_GET_ISSUER_CERT` (browsers and curl fill the gap
from their own caches). `crawler/lib/ca.mjs` adds every `*.pem` here to Node's default trust
store, alongside the default roots rather than replacing them. Only public intermediates and
cross-signs belong here, each downloaded from the issuing CA.

| File | Certificate | Issuer | Expires | Source | Needed by |
|---|---|---|---|---|---|
| letsencrypt-yr1.pem | Let's Encrypt YR1 | ISRG Root YR | 2028-09-02 | http://yr1.i.lencr.org/ (AIA) | www.hri.res.in |
| letsencrypt-root-yr-by-x1.pem | ISRG Root YR (cross-sign) | ISRG Root X1 | 2032-09-02 | https://letsencrypt.org/certs/gen-y/root-yr-by-x1.pem | www.hri.res.in (Root YR is not yet in trust stores) |
| globalsign-gcc-r46-alphassl-2025.pem | GlobalSign GCC R46 AlphaSSL CA 2025 | GlobalSign Root R46 | 2029-06-23 | http://secure.globalsign.com/cacert/gsgccr46alphasslca2025.crt (AIA) | www.aries.res.in (the server sends the R6 AlphaSSL intermediate instead) |
| sectigo-dv-r36.pem | Sectigo Public Server Authentication CA DV R36 | Sectigo Root R46 | 2036-03-21 | http://crt.sectigo.com/SectigoPublicServerAuthenticationCADVR36.crt (AIA) | www.ipr.res.in |
| sectigo-ov-r36.pem | Sectigo Public Server Authentication CA OV R36 | Sectigo Root R46 | 2036-03-21 | http://crt.sectigo.com/SectigoPublicServerAuthenticationCAOVR36.crt (AIA); SHA-256 65:42:D1:76…85:30 | iitj.ac.in, erponline.iitj.ac.in (the server sends only the leaf) |
| globalsign-gcc-r46-ov-tls-2025.pem | GlobalSign GCC R46 OV TLS CA 2025 | GlobalSign Root R46 | 2029-06-23 | http://secure.globalsign.com/cacert/gsgccr46ovtlsca2025.crt (AIA); SHA-256 D1:60:E2:DE…63:F9 | iitbhilai.ac.in (the server sends only the leaf; not the AlphaSSL file above) |
| digicert-rapidssl-g5-rsa4096-2022.pem | RapidSSL G5 TLS RSA4096 SHA384 2022 CA1 | DigiCert TLS RSA4096 Root G5 | 2032-06-01 | http://cacerts.digicert.com/RapidSSLG5TLSRSA4096SHA3842022CA1.crt (AIA); SHA-256 BB:32:09:85…AA:E6 | iitgoa.ac.in (the server sends only the leaf since its 2026-11-23 renewal) |

To add one: `openssl s_client -connect HOST:443 -servername HOST </dev/null | openssl x509 -noout -issuer -ext authorityInfoAccess`,
download the "CA Issuers" URL, convert it with `openssl x509 -inform DER -in X.crt -out NAME.pem`, and add a row here.
