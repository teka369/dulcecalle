process.env.JWT_SECRET ??= "test-access-secret";
process.env.JWT_REFRESH_SECRET ??= "test-refresh-secret";
process.env.CORS_ORIGIN ??= "http://localhost:8080";
process.env.NODE_ENV = "test";
process.env.DISABLE_THROTTLE ??= "1";

// Legacy integration scenarios opt into immediate signup; production always enforces review.
process.env.REGISTRATION_REQUIRE_APPROVAL ??= "false";
