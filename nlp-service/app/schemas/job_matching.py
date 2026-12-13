from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


class StructuredResume(BaseModel):
    model_config = ConfigDict(extra="forbid")
    technical_skills: list[str] = Field(default_factory=list)
    job_title: str = Field(default="", max_length=255)
    about_me: str = Field(default="", max_length=8001)

    @field_validator("technical_skills")
    @classmethod
    def bounded_skills(cls, value):
        if any(len(name) > 255 for name in value) or sum(len(name) for name in value) > 20000:
            raise ValueError("skill text exceeds input budget")
        return value


class Candidate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    mode: str = Field(..., pattern=r"^(skills|resume|combined)$")
    profile_text: str = Field(default="", max_length=20_000)
    profile_skills: list[str] = Field(default_factory=list)
    resume_text: str = Field(default="", max_length=20_000)
    resume_status: str = Field(default="missing", max_length=30)
    resume_layout: str = Field(default="section_lines", max_length=40)
    resume_structured: StructuredResume | None = None

    @field_validator("profile_skills")
    @classmethod
    def bounded_skill_names(cls, value):
        # Character budget, never an arbitrary ten-skill limit.
        if any(len(name) > 255 for name in value) or sum(len(name) for name in value) > 20_000:
            raise ValueError("skill names exceed input budget")
        return value


class JobForMatching(BaseModel):
    model_config = ConfigDict(extra="forbid")
    job_posting_id: UUID
    title: str = Field(..., min_length=1, max_length=255)
    description: str = Field(default="", max_length=20_000)


class MatchingOptions(BaseModel):
    model_config = ConfigDict(extra="forbid")

    top_k: int = Field(..., ge=1, le=100)
    min_score: float = Field(..., ge=0, le=1, allow_inf_nan=False)


class JobMatchRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    schema_version: str = Field(..., pattern=r"^job-matching\.v2$")
    candidate: Candidate
    jobs: list[JobForMatching]
    options: MatchingOptions

    @model_validator(mode="after")
    def job_ids_must_be_unique(self) -> "JobMatchRequest":
        ids = [job.job_posting_id for job in self.jobs]
        if len(ids) != len(set(ids)):
            raise ValueError("jobs must not contain duplicate job_posting_id values")
        return self


class JobMatchResult(BaseModel):
    model_config = ConfigDict(extra="forbid")

    job_posting_id: str
    score: float = Field(..., ge=0, le=1, allow_inf_nan=False)
    rank: int = Field(..., ge=1)
    breakdown: dict
    matched_skills: list[str]
    unmatched_skills: list[str]


class JobMatchResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    schema_version: str = "job-matching.v2"
    matches: list[JobMatchResult]
    analysis: dict
