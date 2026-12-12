"""Publish only the production draft staged by EAS, with both translations."""

import json
import os
from pathlib import Path

EDITS = "https://androidpublisher.googleapis.com/androidpublisher/v3/applications/fit.linky.app/edits"


def production_release(track, code, version, notes):
    if track["track"] != "production":
        raise ValueError("Unexpected Google Play track")
    drafts = []
    for release in track["releases"]:
        if any(int(v) > int(code) for v in release["versionCodes"]):
            raise ValueError("A newer version already exists on Google Play")
        if release["status"] == "completed":
            if release["versionCodes"] == [code]:
                return None
        else:
            drafts.append((release["status"], release["versionCodes"]))
    if drafts != [("draft", [code])]:
        raise ValueError("Expected the matching production draft and no concurrent rollout")
    return {
        "name": version,
        "status": "completed",
        "versionCodes": [code],
        "releaseNotes": [
            {"language": locale, "text": (notes / locale).read_text().strip()}
            for locale in ("en-US", "cs-CZ")
        ],
    }


def publish(session, code, version, notes):
    def request(method, url, **kwargs):
        response = session.request(method, url, timeout=60, **kwargs)
        response.raise_for_status()
        return response

    edit = EDITS + "/" + request("POST", EDITS, json={}).json()["id"]
    url = edit + "/tracks/production"
    release = production_release(request("GET", url).json(), code, version, notes)
    if release is None:
        request("DELETE", edit)
        return
    request("PUT", url, json={"track": "production", "releases": [release]})
    request("POST", edit + ":commit")


if __name__ == "__main__":
    from google.auth.transport.requests import AuthorizedSession
    from google.oauth2.service_account import Credentials

    credentials = Credentials.from_service_account_info(
        json.loads(os.environ["GOOGLE_PLAY_SERVICE_ACCOUNT_JSON"]),
        scopes=["https://www.googleapis.com/auth/androidpublisher"],
    )
    with AuthorizedSession(credentials) as session:
        publish(
            session,
            os.environ["VERSION_CODE"],
            os.environ["RELEASE_TAG"].removeprefix("linky-v"),
            Path(os.environ["RUNNER_TEMP"]) / "notes",
        )
