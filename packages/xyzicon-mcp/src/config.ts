import { version } from '../package.json';

export const SERVER_NAME = 'xyzicon-mcp';
export const SERVER_VERSION: string = version;

export const BASE_URL = (process.env.XYZICON_BASE_URL || 'https://xyzicon.com').replace(/\/+$/, '');

/** Studio links longer than this may be truncated by chat clients, browsers or link shorteners. */
export const MAX_SAFE_URL_LENGTH = 8 * 1024;
