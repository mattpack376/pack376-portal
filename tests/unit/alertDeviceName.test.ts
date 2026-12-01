/*
 * What the Admin's device list calls each device. Only words from fixed lists,
 * never any part of its address.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { alertDeviceName, alertDeviceSource } from "@/lib/alertRules";

const apple = "https://web.push.apple.com/secret";
const google = "https://fcm.googleapis.com/fcm/send/secret";
const web = (endpoint: string, deviceLabel: string | null = null) => alertDeviceName({ kind: "WEB", endpoint, deviceLabel });
const app = (endpoint: string) => alertDeviceName({ kind: "IOS", endpoint, deviceLabel: null });

describe("what a device is called", () => {
  it("is its kind and browser", () => {
    assert.equal(web(apple, "Phone · iOS · Safari"), "iPhone · Safari");
    // A Home Screen web app doesn't name a browser.
    assert.equal(web(apple, "Phone · iOS"), "iPhone");
    assert.equal(web(google, "Phone · Android · Chrome"), "Android phone · Chrome");
    assert.equal(web(google, "Automated · curl"), "Automated · curl");
  });

  it("allows that an iPad calls itself a Mac, only where that's possible", () => {
    assert.equal(web(apple, "Computer · macOS · Safari"), "Mac or iPad · Safari");
    assert.equal(web(google, "Computer · macOS · Chrome"), "Mac · Chrome");
  });

  it("falls back to its push service when it signed up before this was kept", () => {
    assert.equal(web(apple), "Apple device");
    assert.equal(web(google), "Android or Chrome");
    assert.equal(web("https://updates.push.services.mozilla.com/wpush/v2/secret"), "Firefox");
    assert.equal(web("https://wns2-bl2p.notify.windows.com/w/secret"), "Windows computer");
    assert.equal(web("not an address"), "Device");
  });

  it("tells an app copy run from Xcode from a real one", () => {
    assert.equal(app(`apns:${"ab".repeat(32)}`), "iPhone or iPad");
    assert.equal(app(`apns-sandbox:${"ab".repeat(32)}`), "iPhone or iPad (test copy)");
  });

  it("doesn't guess which kind of Android device an app install is", () => {
    assert.equal(alertDeviceName({ kind: "ANDROID", endpoint: `fcm:${"aB-_:".repeat(30)}`, deviceLabel: null }), "Android phone or tablet");
  });

  it("goes with where it signed up", () => {
    assert.equal(alertDeviceSource({ kind: "ANDROID", portal: false }), "Android app");
    assert.equal(alertDeviceSource({ kind: "IOS", portal: false }), "iPhone app");
    assert.equal(alertDeviceSource({ kind: "WEB", portal: true }), "Portal");
    assert.equal(alertDeviceSource({ kind: "WEB", portal: false }), "Website");
  });
});
