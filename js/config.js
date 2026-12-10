"use strict";
// Google sign-in for Drive sync. The Client ID is public by design (it is not a password).
(self.TN = self.TN || {}).config = {
  CLIENT_ID: "109108295301-jt7ss428tifgbt3dlokr22l5og2va1tg.apps.googleusercontent.com",
  SCOPE: "https://www.googleapis.com/auth/drive https://www.googleapis.com/auth/spreadsheets openid email",
  FOLDER: "Trail Notes",
  FIREBASE: { apiKey: "AIzaSyDdtEiJuWkG3smJSDR5j6f-IvOUVVTrF70", projectId: "trail-notes-acd6d" },   // Hall of Scouts: paste these two from the Firebase project (see firebase/SETUP.md)
  MANAGERS: ["trailnotes.admin@gmail.com", "trailnotes.ops@gmail.com"],   // accounts that get the Zone planner screen (the Firebase rules enforce it for real)
  SUPPORT_KEY: "",   // the relay's secret code (support-relay-v4.gs); leave empty until you set one there
  SUPPORT_URL: "https://script.google.com/macros/s/AKfycbxMRDwKhlGqGo_9KpD1XNHpjVzoH51o9RfqE_uqC4aL-wSt8VZcgO-5q9v50CTVJoGTkg/exec",   // the support relay (web app address from support-relay.gs); empty until it is deployed. Error logs go here after each sync.
  REPORT_TO: "",   // where "Report a problem" emails go; empty = the person types the address
};
