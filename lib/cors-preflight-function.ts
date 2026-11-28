import * as cloudfront from "aws-cdk-lib/aws-cloudfront"
import { Construct } from "constructs"

export class CorsPreflightFunction extends cloudfront.Function {
  constructor(scope: Construct, id: string) {
    super(scope, id, {
      code: cloudfront.FunctionCode.fromInline(`
function handler(event) {
  var request = event.request;
  if (request.method === "OPTIONS") {
    return {
      statusCode: 200,
      statusDescription: "OK",
      headers: {
        "access-control-allow-origin": { value: "*" },
        "access-control-allow-methods": { value: "GET,HEAD,OPTIONS,PUT,POST,DELETE" },
        "access-control-allow-headers": { value: "*" },
        "access-control-max-age": { value: "86400" }
      }
    };
  }
  return request;
}
      `),
    })
  }
}
