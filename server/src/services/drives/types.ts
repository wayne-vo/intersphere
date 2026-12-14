import type { Readable } from "node:stream";

export const DRIVE_KINDS = ["sftp", "webdav", "ftp", "smb", "onedrive"] as const;
export type DriveKind = (typeof DRIVE_KINDS)[number];

/** Everything needed to reach a drive. Stored encrypted; secrets never go back to the client. */
export interface DriveConfig {
  host?: string;
  port?: number;
  username?: string;
  password?: string;
  /** SFTP: private key (OpenSSH/PEM) and its passphrase. */
  privateKey?: string;
  passphrase?: string;
  /** SFTP: pinned host key fingerprint ("SHA256:…"), set on first successful connect. */
  hostKey?: string;
  /** WebDAV: full base URL, e.g. https://dav.example.org/remote.php/dav/files/me */
  url?: string;
  /** WebDAV/FTPS: accept self-signed certificates. */
  insecureTls?: boolean;
  /** FTP: plain, explicit TLS (FTPES) or implicit TLS (FTPS). */
  secure?: "none" | "explicit" | "implicit";
  /** SMB: share name and optional workgroup/domain. */
  share?: string;
  domain?: string;
  /** OneDrive: OAuth tokens and the signed-in account. */
  accessToken?: string;
  refreshToken?: string;
  expiresAt?: number;
  account?: string;
  /** Folder on the server that appears as the drive's root. */
  root?: string;
}

export interface RawEntry {
  name: string;
  type: "dir" | "file";
  size: number;
  mtime: number;
  mime?: string;
}

export interface ReadResult {
  stream: Readable;
  size: number | null;
  /** Present when only part of the file is sent (HTTP 206). */
  range?: { start: number; end: number; total: number };
}

/** All paths are absolute on the remote side ("/a/b"), already joined with the drive's root. */
export interface Driver {
  list(dir: string): Promise<RawEntry[]>;
  stat(path: string): Promise<RawEntry>;
  read(path: string, range?: { start: number; end?: number }): Promise<ReadResult>;
  /** size: byte count when known (OneDrive needs it for large uploads). */
  write(path: string, body: Readable, size?: number): Promise<void>;
  mkdir(path: string): Promise<void>;
  remove(path: string, isDir: boolean): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  /** Only where the protocol can copy on the server. */
  copy?(from: string, to: string): Promise<void>;
  close(): Promise<void>;
  /** Preview image (OneDrive only), "small" ≈ 176 px, "large" ≈ 800 px. */
  thumbnail?(path: string, size: "small" | "large"): Promise<ReadResult & { type: string }>;
  /** SFTP only: the host key seen during this connection. */
  fingerprint?: string;
}
