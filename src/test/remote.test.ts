import { expect, test } from "vitest";
import { getRemoteConfig, saveRemoteCredentials } from "../api/bridge";

test("links cannot redirect existing credentials or install their own", () => {
  saveRemoteCredentials("https://trusted.test/", "session");
  history.replaceState(null, "", "/?gateway=https://other.test&token=injected");
  expect(getRemoteConfig()).toEqual({baseUrl: "https://trusted.test", token: "session"});
  expect(localStorage.getItem("nubi_remote_token")).toBeNull();
  expect(() => saveRemoteCredentials("http://remote.test", "secret")).toThrow();
});
