import { apiRequest } from "./client.js";

export function getMyMentor({ signal } = {}) {
  return apiRequest("/api/mentors/me", {
    method: "GET",
    signal,
    headers: { "Cache-Control": "no-cache" },
  });
}

export function createMentor(data) {
  return apiRequest("/api/mentors", {
    method: "POST",
    body: data,
  });
}

export function updateMyMentor(data, { id, profile_version }) {
  return apiRequest("/api/mentors/me", {
    method: "PUT",
    body: { ...data, mentor_id: id, expected_version: profile_version },
  });
}

export function resendMyMentorVerification({ id, profile_version }) {
  return apiRequest("/api/mentors/me/verification-link", {
    method: "POST",
    body: { mentor_id: id, expected_version: profile_version },
  });
}

export function deleteMyMentor({ id, profile_version }) {
  return apiRequest("/api/mentors/me", {
    method: "DELETE",
    body: { mentor_id: id, expected_version: profile_version },
  });
}
