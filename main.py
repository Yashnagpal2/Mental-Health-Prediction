"""
Student Mental Health Prediction API
Run:  uvicorn main:app --reload
Docs: http://127.0.0.1:8000/docs      App: http://127.0.0.1:8000/
"""
from enum import Enum
from pathlib import Path

import joblib
import pandas as pd
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

BASE_DIR = Path(__file__).parent
MODEL_PATH = BASE_DIR / "Mental_Health_Model.pkl"
STATIC_DIR = BASE_DIR / "static"

# ---- Allowed categories (taken from the trained pipeline's encoders) ----
class Gender(str, Enum):
    female = "Female"
    male = "Male"

class AcademicLevel(str, Enum):
    high_school = "High School"
    undergraduate = "Undergraduate"
    graduate = "Graduate"

class Platform(str, Enum):
    facebook = "Facebook"
    instagram = "Instagram"
    kakaotalk = "KakaoTalk"
    line = "LINE"
    linkedin = "LinkedIn"
    snapchat = "Snapchat"
    tiktok = "TikTok"
    twitter = "Twitter"
    vkontakte = "VKontakte"
    wechat = "WeChat"
    whatsapp = "WhatsApp"
    youtube = "YouTube"

class Purpose(str, Enum):
    education = "Education"
    entertainment = "Entertainment"
    networking = "Networking"
    news = "News"

class Stress(str, Enum):
    low = "Low"
    medium = "Medium"
    high = "High"
    very_high = "Very High"

class Country(str, Enum):
    australia = "Australia"
    canada = "Canada"
    france = "France"
    germany = "Germany"
    india = "India"
    mexico = "Mexico"
    turkey = "Turkey"
    uk = "UK"
    usa = "USA"
    other = "Other"  # any country not in the top-10 used during training


class StudentInput(BaseModel):
    Age: int = Field(..., ge=10, le=60, examples=[21])
    Gender: Gender
    Academic_Level: AcademicLevel
    Country: Country
    Study_Hours: float = Field(..., ge=0, le=24, description="Study hours per day")
    Sleep_Hours_Per_Night: float = Field(..., ge=0, le=24)
    Physical_Activity_Hours: float = Field(..., ge=0, le=24, description="Hours per day")
    Avg_Daily_Usage_Hours: float = Field(..., ge=0, le=24, description="Social media hours per day")
    Daily_Unlocks: int = Field(..., ge=0, le=1000, description="Phone unlocks per day")
    Most_Used_Platform: Platform
    Purpose_Of_Use: Purpose
    Stress_Level: Stress


class PredictionOutput(BaseModel):
    predicted_score: float
    category: str
    message: str


# ---- App ----
app = FastAPI(title="Student Mental Health Prediction API", version="1.0.0")
app.add_middleware(
    CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"]
)

try:
    model = joblib.load(MODEL_PATH)
except Exception as e:  # surface a clear error instead of a cryptic import failure
    model = None
    MODEL_ERROR = str(e)


def interpret(score: float) -> tuple[str, str]:
    """Higher score = better mental well-being (dataset convention)."""
    if score >= 7.5:
        return "Good", "Predicted well-being is on the healthy side. Keep up your current habits."
    if score >= 6:
        return "Moderate", "Predicted well-being is average. Small changes in sleep, screen time or stress could help."
    return "Needs attention", "Predicted well-being is on the lower side. Consider reducing screen time, improving sleep and talking to someone you trust."


@app.get("/health")
def health():
    return {"status": "ok" if model is not None else "model_not_loaded"}


@app.get("/options")
def options():
    """Dropdown values for the frontend."""
    return {
        "Gender": [e.value for e in Gender],
        "Academic_Level": [e.value for e in AcademicLevel],
        "Country": [e.value for e in Country],
        "Most_Used_Platform": [e.value for e in Platform],
        "Purpose_Of_Use": [e.value for e in Purpose],
        "Stress_Level": [e.value for e in Stress],
    }


@app.post("/predict", response_model=PredictionOutput)
def predict(data: StudentInput):
    if model is None:
        raise HTTPException(500, f"Model could not be loaded: {MODEL_ERROR}")

    row = {
        "Study_Hours": data.Study_Hours,
        "Physical_Activity_Hours": data.Physical_Activity_Hours,
        "Daily_Unlocks": data.Daily_Unlocks,
        "Avg_Daily_Usage_Hours": data.Avg_Daily_Usage_Hours,
        "Age": data.Age,
        "Sleep_Hours_Per_Night": data.Sleep_Hours_Per_Night,
        "Stress_Level": data.Stress_Level.value,
        "Gender": data.Gender.value,
        "Academic_Level": data.Academic_Level.value,
        "Most_Used_Platform": data.Most_Used_Platform.value,
        "Purpose_Of_Use": data.Purpose_Of_Use.value,
        # Same feature engineering as the notebook: top-10 countries else "Other"
        "Grouped_country": data.Country.value,
    }
    df = pd.DataFrame([row])
    try:
        score = float(model.predict(df)[0])
    except Exception as e:
        raise HTTPException(500, f"Prediction failed: {e}")

    category, message = interpret(score)
    return PredictionOutput(predicted_score=round(score, 2), category=category, message=message)


# index.html can live in ./static/index.html OR right next to main.py
def find_index() -> Path | None:
    for candidate in (STATIC_DIR / "index.html", BASE_DIR / "index.html"):
        if candidate.exists():
            return candidate
    return None


if STATIC_DIR.is_dir():
    app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")


@app.get("/", include_in_schema=False)
def index():
    page = find_index()
    if page is None:
        raise HTTPException(404, "index.html not found. Put it next to main.py or inside a 'static' folder.")
    return FileResponse(page)
