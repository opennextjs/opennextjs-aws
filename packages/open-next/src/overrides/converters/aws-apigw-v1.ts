import type { APIGatewayProxyEvent, APIGatewayProxyResult } from "aws-lambda";
import { parseSetCookieHeader } from "http/util";
import type { InternalEvent, InternalResult } from "types/open-next";
import type { Converter } from "types/overrides";
import { fromReadableStream } from "utils/stream";

import { debug } from "../../adapters/logger";
import {
  extractHostFromHeaders,
  parseCookies,
  removeUndefinedFromQuery,
} from "./utils";

function normalizeAPIGatewayProxyEventHeaders(
  event: APIGatewayProxyEvent,
): Record<string, string> {
  const headers: Record<string, string> = {};

  for (const [key, values] of Object.entries(event.multiValueHeaders || {})) {
    if (values) {
      const lowerKey = key.toLowerCase();
      headers[lowerKey] = values.join(lowerKey === "cookie" ? "; " : ",");
    }
  }
  for (const [key, value] of Object.entries(event.headers || {})) {
    const lowerKey = key.toLowerCase();
    if (value && !(lowerKey === "cookie" && headers.cookie)) {
      headers[lowerKey] = value;
    }
  }
  return headers;
}

function normalizeAPIGatewayProxyEventQueryParams(
  event: APIGatewayProxyEvent,
): string {
  // Note that the same query string values are returned in both
  // "multiValueQueryStringParameters" and "queryStringParameters".
  // We only need to use one of them.
  // For example:
  //   "?name=foo" appears in the event object as
  //   {
  //     ...
  //     queryStringParameters: { name: 'foo' },
  //     multiValueQueryStringParameters: { name: [ 'foo' ] },
  //     ...
  //   }
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(
    event.multiValueQueryStringParameters || {},
  )) {
    if (value !== undefined) {
      for (const v of value) {
        params.append(key, v);
      }
    }
  }
  const value = params.toString();
  return value ? `?${value}` : "";
}

function normalizeAPIGatewayProxyEventMultiValueQueryStringParameters(
  event: APIGatewayProxyEvent,
): Record<string, string[] | string> {
  const params: Record<string, string | string[]> = {};
  for (const [key, value] of Object.entries(
    event.multiValueQueryStringParameters || {},
  )) {
    if (value !== undefined && Array.isArray(value)) {
      if (value.length === 1) {
        params[key] = value[0];
      } else {
        params[key] = value;
      }
    }
  }
  return params;
}

async function convertFromAPIGatewayProxyEvent(
  event: APIGatewayProxyEvent,
): Promise<InternalEvent> {
  const { path, body, httpMethod, requestContext, isBase64Encoded } = event;
  const headers = normalizeAPIGatewayProxyEventHeaders(event);
  return {
    type: "core",
    method: httpMethod,
    rawPath: path,
    url: `https://${extractHostFromHeaders(headers)}${path}${normalizeAPIGatewayProxyEventQueryParams(event)}`,
    body: Buffer.from(body ?? "", isBase64Encoded ? "base64" : "utf8"),
    headers,
    remoteAddress: requestContext.identity.sourceIp,
    query: removeUndefinedFromQuery(
      normalizeAPIGatewayProxyEventMultiValueQueryStringParameters(event),
    ),
    cookies: parseCookies(headers.cookie),
  };
}

async function convertToApiGatewayProxyResult(
  result: InternalResult,
): Promise<APIGatewayProxyResult> {
  const headers: Record<string, string> = {};
  const multiValueHeaders: Record<string, string[]> = {};
  Object.entries(result.headers).forEach(([key, value]) => {
    // The cookies of a response can be joined with "," in a single string (see `convertRes`),
    // they have to be sent as separate `Set-Cookie` headers.
    if (key.toLowerCase() === "set-cookie" && typeof value === "string") {
      const cookies = parseSetCookieHeader(value);
      if (cookies.length > 0) {
        multiValueHeaders[key] = cookies;
      }
      return;
    }
    if (Array.isArray(value)) {
      multiValueHeaders[key] = value;
    } else {
      if (value === null) {
        headers[key] = "";
        return;
      }
      headers[key] = value;
    }
  });

  const body = await fromReadableStream(result.body, result.isBase64Encoded);

  const response: APIGatewayProxyResult = {
    statusCode: result.statusCode,
    headers,
    body,
    isBase64Encoded: result.isBase64Encoded,
    multiValueHeaders,
  };
  debug(response);
  return response;
}

export default {
  convertFrom: convertFromAPIGatewayProxyEvent,
  convertTo: convertToApiGatewayProxyResult,
  name: "aws-apigw-v1",
} as Converter;
