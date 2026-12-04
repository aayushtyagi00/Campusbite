const fetchWithFixtures = globalThis.fetch;

globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (url.href === "https://challenges.cloudflare.com/turnstile/v0/siteverify") {
    const request = input instanceof Request ? input.clone() : input;
    const token = (await new Request(request, init).formData()).get("response");
    if (token === "student-sign-in-fixture") {
      return Response.json({ success: true, action: "student-sign-in", hostname: "127.0.0.1" });
    }
    if (token === "applicant-fixture" || token === "applicant-wrong-host-fixture") {
      return Response.json({
        success: true,
        action: "vendor-applicant",
        hostname: token === "applicant-fixture" ? "127.0.0.1" : "other.example.test",
      });
    }
  }
  return fetchWithFixtures(input, init);
};
