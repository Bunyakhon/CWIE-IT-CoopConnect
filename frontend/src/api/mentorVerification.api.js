import { apiRequest } from "./client.js";

const capability = token => ({ auth: false, headers: { Authorization: `Bearer ${token}` } });

export function verifyMentorToken(token) {
  return apiRequest("/api/mentor-verification/verify", capability(token));
}

export function updateMentorProfile(token, data) {
  return apiRequest("/api/mentor-verification/profile", {
    method: "PUT",
    body: data,
    ...capability(token),
  });
}

export function confirmMentorVerification(token, version) {
  return apiRequest("/api/mentor-verification/confirm", {
    method: "POST",
    body: { expected_version: version },
    ...capability(token),
  });
}
