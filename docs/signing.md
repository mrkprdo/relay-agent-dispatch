# Windows code signing

Release installers are unsigned by default. Windows SmartScreen warns users until the executable is signed with a trusted code-signing certificate.

## What to prepare

- A code-signing certificate exported as `.pfx` or `.p12` from a public CA, or an EV/HSM-backed certificate supported by electron-builder.
- The certificate password.
- A timestamp server URL, for example `http://timestamp.digicert.com`.

## Environment variables

electron-builder reads these variables automatically:

```powershell
$env:CSC_LINK = "C:\secure\relay-codesign.pfx"
$env:CSC_KEY_PASSWORD = "<certificate password>"
```

For EV or cloud signing, follow electron-builder's `win.signtoolOptions` or `win.azureSignOptions` configuration and keep credentials in CI secrets.

## Publish a signed build

```powershell
npm test
npm run package
```

`npm run package` runs `npm run build`, then `scripts/package-app.mjs`. When `CSC_LINK` and `CSC_KEY_PASSWORD` are present, electron-builder signs the installer and executables before writing the artifacts to `release/`.

Verify the signature before uploading:

```powershell
Get-AuthenticodeSignature "release\Relay Setup <version>.exe" | Format-List Status,SignerCertificate
```

Upload the signed `.exe`, `.blockmap`, `latest.yml`, and `build-hash.json` to the update feed. Never commit the certificate or password; store them in GitHub Actions secrets for the release workflow.
