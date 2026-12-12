export { ClickAmbassador, type ClientOptions, DEFAULT_BASE_URL, OPERATIONS, type ResponseMeta, SDK_VERSION } from "./client.js";
export {
  type DeviceEndpoint,
  type DeviceLogin,
  DeviceLoginError,
  type DeviceLoginRequest,
  type DeviceToken,
  pollDeviceLogin,
  pollDeviceLoginOnce,
  startDeviceLogin,
} from "./device.js";
export {
  ClickAmbassadorError,
  ConflictError,
  ConnectionError,
  type ErrorCode,
  type ErrorDetail,
  ForbiddenError,
  InternalError,
  InvalidError,
  NotFoundError,
  RateLimitedError,
  TimeoutError,
  UnauthorizedError,
  UnsupportedError,
} from "./errors.js";
export { API_VERSION, type DryRunOperationId, type PaginatedOperationId } from "./generated/operations.js";
export type { Resources } from "./generated/resources.js";
export type { components, operations, paths } from "./generated/types.js";
export { Page } from "./pagination.js";
export type {
  ItemOf,
  Method,
  OperationDescriptor,
  OperationId,
  OptionsOf,
  PagedMethod,
  ParamsOf,
  RequestOptions,
  ResponseOf,
} from "./types.js";

import type { components } from "./generated/types.js";
/** The named schemas of the API: `Schemas["Campaign"]`. */
export type Schemas = components["schemas"];
