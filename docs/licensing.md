# Licensing

An Uptend installation runs as the **Community edition** until a licence key is
added. The Community edition manages up to **3 servers**. A licence key raises
that limit to the number of servers it was issued for.

The limit is checked only when a server is added. Servers and applications that
are already registered keep running whatever happens to the licence: if it
expires or is removed, existing servers are untouched and only adding a server
beyond the Community limit is refused. Every server counts, in every
organisation, until it is decommissioned.

## For customers: adding a licence key

1. Sign in as an Administrator of the platform (not of a customer organisation).
2. Open **Settings → Licence**.
3. Paste the key and choose **Activate**. Line breaks and spaces in the pasted
   key are ignored.

The page shows how many servers are in use, the limit, who the licence is for
and when it expires. **Remove licence** returns the installation to the
Community edition.

The key is checked on the control plane itself. Nothing is sent to Uptend or
anywhere else, so it works on servers with no internet access.

When the limit is reached, **Add Server** says how many servers the licence
allows and how many are registered, and the API answers `POST /servers` with
`402 Payment Required`.

API: `GET /license`, `PUT /license` (body `{"key": "..."}`) and `DELETE /license`,
all for platform Administrators only (`manage_license`).

## For the vendor: issuing licence keys

A key is `UPTEND1.<payload>.<signature>`: base64url JSON (licence id, customer,
edition, server count, issue date, expiry) signed with an Ed25519 private key.
The control plane holds only the matching public key (`PUBLIC_KEYS` in
`services/control-plane/app/domain/licensing.py`), so it can check keys but
never make them. Changing any part of a key makes it invalid.

### The signing key

The private signing key is **not** in the repository. Keep it backed up
somewhere safe, such as a password manager or an encrypted drive:

- Whoever has it can issue licences for any number of servers.
- Without it, you cannot issue new keys that installations already shipped
  will accept. You would have to release a new version with a new public key.

To start a new signing key, for example if the old one leaks:

```sh
python -m app.cli.license_tool keygen --out /safe/place/license-signing-key.pem
```

This prints the new public key. Add it to `PUBLIC_KEYS` and release a new
version. Keep the old public key in the list until every customer has a key
signed with the new one.

### Issuing a key

Run from `services/control-plane`, with the signing key at hand:

```sh
python -m app.cli.license_tool issue --signing-key /safe/place/license-signing-key.pem \
    --customer "Acme Ltd" --servers 10 --expires 2027-12-31
```

- `--servers` is the number of servers the customer may register.
- `--expires` is the last day the licence is valid. Leave it out for a licence
  that never expires.
- `--edition` defaults to `pro`.

The command prints the key: send it to the customer. It warns you if the
signing key does not match this version's `PUBLIC_KEYS`.

With Docker, mount the folder holding the signing key read-only:

```sh
docker run --rm -v "$PWD:/app" -v "/safe/place:/keys:ro" -w /app uptend-control-plane:latest \
    python -m app.cli.license_tool issue --signing-key /keys/license-signing-key.pem \
    --customer "Acme Ltd" --servers 10 --expires 2027-12-31
```

### Checking a key

```sh
python -m app.cli.license_tool inspect UPTEND1.xxxx.yyyy
```

This prints the customer, server count and expiry, or says why the key is not
valid.

### Renewals and upgrades

Issue a new key with the new server count or expiry date. The customer pastes
it under **Settings → Licence**, and it replaces the old one.

## Limits of a self-hosted licence

Customers run Uptend on their own machines, so a determined customer could
change the source to remove the check. The licence keeps honest customers
honest and makes the terms clear. It is not copy protection. Your contract or
terms of use are what make unlicensed use a breach.
