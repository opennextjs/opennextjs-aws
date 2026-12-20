/* eslint-disable sonarjs/no-duplicate-string */
import { Readable } from "node:stream";
import converter from "@opennextjs/aws/overrides/converters/aws-apigw-v1.js";
import type { APIGatewayProxyEvent, APIGatewayProxyResult } from "aws-lambda";

describe("convertTo", () => {
  describe("AWS API Gateway v2 Result", () => {
    it("Should parse the headers", async () => {
      const response = (await converter.convertTo({
        body: Readable.toWeb(Readable.from(Buffer.from(""))),
        headers: {
          "content-type": "application/json",
          test: "test",
        },
        isBase64Encoded: false,
        statusCode: 200,
      })) as APIGatewayProxyResult;

      expect(response.headers).toStrictEqual({
        "content-type": "application/json",
        test: "test",
      });
    });

    it("Should parse the headers with arrays", async () => {
      const response = (await converter.convertTo({
        body: Readable.toWeb(Readable.from(Buffer.from(""))),
        headers: {
          test: ["test1", "test2"],
        },
        isBase64Encoded: false,
        statusCode: 200,
      })) as APIGatewayProxyResult;

      expect(response.multiValueHeaders).toStrictEqual({
        test: ["test1", "test2"],
      });
    });

    it("Should parse single and array headers", async () => {
      const response = (await converter.convertTo({
        body: Readable.toWeb(Readable.from(Buffer.from(""))),
        headers: {
          single: "test",
          multi: ["test1", "test2"],
        },
        isBase64Encoded: false,
        statusCode: 200,
      })) as APIGatewayProxyResult;

      expect(response.headers).toStrictEqual({
        single: "test",
      });
      expect(response.multiValueHeaders).toStrictEqual({
        multi: ["test1", "test2"],
      });
    });

    it("Should send every Set-Cookie of a comma-joined value as a separate header", async () => {
      // The server joins the cookies of a response with ","
      // (see `convertRes`), the external rewrite proxy does the same.
      const response = (await converter.convertTo({
        body: Readable.toWeb(Readable.from(Buffer.from(""))),
        headers: {
          "set-cookie":
            "first=1; Path=/; Expires=Sun, 14 Apr 2024 22:19:07 GMT; HttpOnly, second=2; Path=/; Secure",
        },
        isBase64Encoded: false,
        statusCode: 200,
      })) as APIGatewayProxyResult;

      expect(response.headers).toStrictEqual({});
      expect(response.multiValueHeaders).toStrictEqual({
        "set-cookie": [
          "first=1; Path=/; Expires=Sun, 14 Apr 2024 22:19:07 GMT; HttpOnly",
          "second=2; Path=/; Secure",
        ],
      });
    });
  });
});

describe("convertFrom", () => {
  function createGetEvent(
    headers: APIGatewayProxyEvent["headers"],
    multiValueHeaders?: APIGatewayProxyEvent["multiValueHeaders"],
  ): APIGatewayProxyEvent {
    return {
      body: null,
      headers,
      multiValueHeaders: multiValueHeaders as any,
      httpMethod: "GET",
      isBase64Encoded: false,
      path: "/",
      pathParameters: null,
      queryStringParameters: null,
      multiValueQueryStringParameters: null,
      stageVariables: null,
      requestContext: {
        identity: {
          sourceIp: "::1",
        },
      } as any,
      resource: "",
    };
  }

  it("Should convert a simple APIGatewayProxyEvent", async () => {
    const event: APIGatewayProxyEvent = {
      body: JSON.stringify({ message: "Hello, world!" }),
      headers: {
        "content-type": "application/json",
      },
      multiValueHeaders: {},
      httpMethod: "POST",
      isBase64Encoded: false,
      path: "/",
      pathParameters: null,
      queryStringParameters: null,
      multiValueQueryStringParameters: null,
      stageVariables: null,
      requestContext: {
        identity: {
          sourceIp: "::1",
        },
      } as any,
      resource: "",
    };

    const response = await converter.convertFrom(event);

    expect(response).toEqual({
      type: "core",
      method: "POST",
      rawPath: "/",
      url: "https://on/",
      body: Buffer.from('{"message":"Hello, world!"}'),
      headers: {
        "content-type": "application/json",
      },
      remoteAddress: "::1",
      query: {},
      cookies: {},
    });
  });

  it("Should handle multiValueHeaders", async () => {
    const event: APIGatewayProxyEvent = {
      body: JSON.stringify({ message: "Hello, world!" }),
      headers: {},
      multiValueHeaders: {
        test: ["test1", "test2"],
      },
      httpMethod: "POST",
      isBase64Encoded: false,
      path: "/",
      pathParameters: null,
      queryStringParameters: null,
      multiValueQueryStringParameters: null,
      stageVariables: null,
      requestContext: {
        identity: {
          sourceIp: "::1",
        },
      } as any,
      resource: "",
    };

    const response = await converter.convertFrom(event);

    expect(response).toEqual({
      type: "core",
      method: "POST",
      rawPath: "/",
      url: "https://on/",
      body: Buffer.from('{"message":"Hello, world!"}'),
      headers: {
        test: "test1,test2",
      },
      remoteAddress: "::1",
      query: {},
      cookies: {},
    });
  });

  it("Should handle queryStringParameters and multiValueQueryStringParameters for single value parameters", async () => {
    const event: APIGatewayProxyEvent = {
      body: JSON.stringify({ message: "Hello, world!" }),
      headers: {},
      multiValueHeaders: {},
      httpMethod: "POST",
      isBase64Encoded: false,
      path: "/",
      pathParameters: null,
      queryStringParameters: {
        test: "test",
      },
      multiValueQueryStringParameters: {
        test: ["test"],
      },
      stageVariables: null,
      requestContext: {
        identity: {
          sourceIp: "::1",
        },
      } as any,
      resource: "",
    };

    const response = await converter.convertFrom(event);

    expect(response).toEqual({
      type: "core",
      method: "POST",
      rawPath: "/",
      url: "https://on/?test=test",
      body: Buffer.from('{"message":"Hello, world!"}'),
      headers: {},
      remoteAddress: "::1",
      query: {
        test: "test",
      },
      cookies: {},
    });
  });

  it("Should handle queryStringParameters and multiValueQueryStringParameters for multi value parameters", async () => {
    const event: APIGatewayProxyEvent = {
      body: JSON.stringify({ message: "Hello, world!" }),
      headers: {},
      multiValueHeaders: {},
      httpMethod: "POST",
      isBase64Encoded: false,
      path: "/",
      pathParameters: null,
      queryStringParameters: {
        test: "testB",
      },
      multiValueQueryStringParameters: {
        test: ["testA", "testB"],
      },
      stageVariables: null,
      requestContext: {
        identity: {
          sourceIp: "::1",
        },
      } as any,
      resource: "",
    };

    const response = await converter.convertFrom(event);

    expect(response).toEqual({
      type: "core",
      method: "POST",
      rawPath: "/",
      url: "https://on/?test=testA&test=testB",
      body: Buffer.from('{"message":"Hello, world!"}'),
      headers: {},
      remoteAddress: "::1",
      query: {
        test: ["testA", "testB"],
      },
      cookies: {},
    });
  });

  it("Should handle cookies", async () => {
    const event: APIGatewayProxyEvent = {
      body: JSON.stringify({ message: "Hello, world!" }),
      headers: {
        "content-type": "application/json",
      },
      multiValueHeaders: {
        cookie: ["test1=1", "test2=2"],
      },
      httpMethod: "POST",
      isBase64Encoded: false,
      path: "/",
      pathParameters: null,
      queryStringParameters: null,
      multiValueQueryStringParameters: null,
      stageVariables: null,
      requestContext: {
        identity: {
          sourceIp: "::1",
        },
      } as any,
      resource: "",
    };

    const response = await converter.convertFrom(event);

    expect(response).toEqual({
      type: "core",
      method: "POST",
      rawPath: "/",
      url: "https://on/",
      body: Buffer.from('{"message":"Hello, world!"}'),
      headers: {
        "content-type": "application/json",
        cookie: "test1=1; test2=2",
      },
      remoteAddress: "::1",
      query: {},
      cookies: {
        test1: "1",
        test2: "2",
      },
    });
  });

  it("Should parse a Cookie header with several cookies", async () => {
    const cookie = "foo=bar; token=abc==; hello=hello%20world";
    const response = await converter.convertFrom(
      createGetEvent({ Cookie: cookie }, { Cookie: [cookie] }),
    );

    expect(response.cookies).toEqual({
      foo: "bar",
      token: "abc==",
      hello: "hello world",
    });
  });

  it("Should join several Cookie values", async () => {
    const response = await converter.convertFrom(
      createGetEvent({ Cookie: "b=2" }, { Cookie: ["a=1", "b=2"] }),
    );

    expect(response.headers.cookie).toBe("a=1; b=2");
    expect(response.cookies).toEqual({ a: "1", b: "2" });
  });

  it("Should parse the Cookie header without multiValueHeaders", async () => {
    const response = await converter.convertFrom(
      createGetEvent({ Cookie: "a=1; b=2" }),
    );

    expect(response.headers.cookie).toBe("a=1; b=2");
    expect(response.cookies).toEqual({ a: "1", b: "2" });
  });

  it("Should keep the first value of a duplicate cookie", async () => {
    const response = await converter.convertFrom(
      createGetEvent({ Cookie: "a=3" }, { Cookie: ["a=1; a=2", "a=3"] }),
    );

    expect(response.cookies).toEqual({ a: "1" });
  });

  it("Should handle base64 encoded body", async () => {
    const event: APIGatewayProxyEvent = {
      body: Buffer.from("Hello, world!").toString("base64"),
      headers: {
        "content-type": "application/json",
      },
      multiValueHeaders: {},
      httpMethod: "GET",
      isBase64Encoded: true,
      path: "/",
      pathParameters: null,
      queryStringParameters: null,
      multiValueQueryStringParameters: null,
      stageVariables: null,
      requestContext: {
        identity: {
          sourceIp: "::1",
        },
      } as any,
      resource: "",
    };

    const response = await converter.convertFrom(event);

    expect(response).toEqual({
      type: "core",
      method: "GET",
      rawPath: "/",
      url: "https://on/",
      body: Buffer.from("Hello, world!"),
      headers: {
        "content-type": "application/json",
      },
      remoteAddress: "::1",
      query: {},
      cookies: {},
    });
  });
});
