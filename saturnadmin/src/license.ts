import { createPrivateKey, createPublicKey, generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { config } from './config.ts';

/**
 * Токен подписки для приложений: `base64url(JSON) + "." + base64url(подпись Ed25519)`.
 * Подписывается сама строка base64url до точки. Публичный ключ вшивается в приложения,
 * поэтому план проверяется и без сети, а правка локальной базы ничего не даёт.
 *
 * Ключ создаётся при первом запуске и хранится в data/. Его потеря = все приложения
 * перестанут принимать новые токены, так что data/ обязательно бэкапить.
 */
const keyPath = join(config.dataDir, 'license-ed25519.pem');
if (!existsSync(keyPath)) {
    const { privateKey } = generateKeyPairSync('ed25519');
    writeFileSync(keyPath, privateKey.export({ format: 'pem', type: 'pkcs8' }), { mode: 0o600 });
}
const privateKey: KeyObject = createPrivateKey(readFileSync(keyPath));

/** 32 байта ключа в base64 — так его ждут CryptoKit (`Curve25519.Signing.PublicKey(rawRepresentation:)`) и libsodium. */
export const publicKeyRaw = createPublicKey(privateKey).export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64');

export interface LicensePayload {
    v: 1;
    sub: string;
    email: string;
    /** free | pro */
    plan: string;
    /** Конец подписки (мс) или null — бессрочно. У free — null. */
    until: number | null;
    /** none | waiting | approved | rejected */
    beta: string;
    iat: number;
    /** После exp приложение должно сходить за новым токеном; без него — считать план free. */
    exp: number;
}

export function issueLicense(p: Omit<LicensePayload, 'v' | 'iat' | 'exp'>) {
    const iat = Date.now();
    const payload: LicensePayload = { v: 1, ...p, iat, exp: iat + config.licenseDays * 24 * 3600_000 };
    const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
    return `${body}.${sign(null, Buffer.from(body), privateKey).toString('base64url')}`;
}
