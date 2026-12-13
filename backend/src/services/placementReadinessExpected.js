// PostgreSQL 16 canonical expressions parsed from placement.schema.js; installed CHECKs compared at activation.
module.exports = {
  "recommendation": {
    "recommendations_consent_check": "((publication_consent AND (consented_at IS NOT NULL)) OR ((NOT publication_consent) AND (consented_at IS NULL)))",
    "recommendations_moderation_check": "(((NOT publication_consent) AND (moderation_status = 'private'::text) AND (approved_version IS NULL) AND (moderated_at IS NULL)) OR (publication_consent AND (((moderation_status = 'pending_review'::text) AND (approved_version IS NULL) AND (moderated_at IS NULL)) OR ((moderation_status = 'approved'::text) AND (approved_version IS NOT NULL) AND (approved_version = version) AND (moderated_at IS NOT NULL)) OR ((moderation_status = 'rejected'::text) AND (approved_version IS NULL) AND (moderated_at IS NOT NULL)))))",
    "recommendations_reason_check": "((char_length(btrim(reason, '\t\n\u000b\f\r                  　﻿'::text)) > 0) AND (char_length(reason) <= 2000) AND (reason !~ '[\\x01-\\x08\\x0B\\x0C\\x0E-\\x1F\\x7F]'::text))",
    "recommendations_value_check": "(recommendation = ANY (ARRAY['recommended'::text, 'not_recommended'::text, 'unsure'::text]))",
    "recommendations_version_check": "(version > 0)"
  },
  "reviews": {
    "recommendation_reviews_actor_check": "(((department_staff_id IS NOT NULL) AND (super_admin_id IS NULL)) OR ((department_staff_id IS NULL) AND (super_admin_id IS NOT NULL)))",
    "recommendation_reviews_decision_check": "((decision = ANY (ARRAY['approve'::text, 'reject'::text])) AND ((reason IS NULL) OR (char_length(reason) <= 2000)) AND ((decision <> 'reject'::text) OR ((reason IS NOT NULL) AND (char_length(btrim(reason)) > 0))))",
    "recommendation_reviews_version_check": "(revision > 0)"
  }
};
