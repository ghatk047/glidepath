#!/usr/bin/env python3
"""Builds market.json, the global market benchmark snapshot (TCO-01).

Inputs (all in sources/, each value traceable to the page it cites):
  market-base-2026-12-04.json  the BMK-01 snapshot (103 rows), moved to the new categories with facets
  official-2026-12-05.json     BLS OEWS May 2025 percentiles, BLS ECEC June 2026, Job Bank 2026 wages
  anchors.json                 FX, India and Mexico salaries, employer on-costs, rate-card anchors
  extra.json                   DC facilities, end-user and AI rows

Output: market.json with
  - the base rows (new categories, facets),
  - FTE benchmark per role family x level x country: base salary and fully loaded annual cost (USD),
  - per-country pay components (bonus %, employer cost %),
  - contingent rate card: 25 role families x 4 levels x 4 countries = 400 hourly rates (USD),
  - the extra rows.

Run: python3 build_market.py   (no network; deterministic)
"""
from __future__ import annotations

import json
import math
from pathlib import Path

HERE = Path(__file__).resolve().parent
SRC = HERE / "sources"
SNAPSHOT_DATE = "2026-12-05"

base = json.loads((SRC / "market-base-2026-12-04.json").read_text())
off = json.loads((SRC / "official-2026-12-05.json").read_text())
anc = json.loads((SRC / "anchors.json").read_text())
extra = json.loads((SRC / "extra.json").read_text())

LEVELS = ["junior", "mid", "senior", "lead"]
COUNTRIES = ["US", "CA", "MX", "IN"]
COUNTRY_NAME = {"US": "United States", "CA": "Canada", "MX": "Mexico", "IN": "India"}
FX = anc["fx"]["per_usd"]
HOURS = anc["productive_hours"]["value"]
CA_HOURS_PER_YEAR = 1950  # Job Bank / StatCan convention: 37.5 h x 52 weeks

# ------------------------------------------------------------------------------------------- role families
# id, label, US SOC, Canada NOC, India Randstad key (or None = derived), Mexico DevsData key (or None = derived)
ROLES = [
    ("app_dev", "Application developer (Java/.NET)", "15-1252", "21232", "dotnet_hyd", "software_developer"),
    ("frontend_dev", "Front-end / web developer", "15-1254", "21234", "frontend_hyd", "web_developer"),
    ("mobile_dev", "Mobile developer", "15-1252", "21232", "javascript_hyd", "software_developer"),
    ("fullstack_dev", "Full-stack developer", "15-1252", "21231", "javascript_hyd", "software_developer"),
    ("mainframe_dev", "Mainframe / COBOL developer", "15-1251", "21230", "java_hyd", None),
    ("erp_functional", "ERP / SAP functional consultant", "15-1211", "21221", "functional_consultant_hyd", None),
    ("erp_technical", "ERP / SAP technical developer", "15-1252", "21232", "sap_hyd", None),
    ("crm_dev", "CRM / Salesforce developer", "15-1252", "21232", "salesforce_hyd", None),
    ("data_engineer", "Data engineer", "15-1243", "21223", "dba_hyd", None),
    ("bi_analyst", "Data / BI analyst", "15-2031", "21223", None, None),
    ("data_scientist", "Data scientist", "15-2051", "21211", "data_scientist_hyd", "data_scientist"),
    ("ai_ml_engineer", "AI / ML engineer", "15-1221", "21211", "data_scientist_blr", None),
    ("business_analyst", "Business analyst", "15-1211", "21221", "functional_consultant_hyd", None),
    ("product_owner", "Product owner", "13-1111", "11201", "project_mgmt_blr", None),
    ("project_manager", "Project manager", "13-1082", "11201", "project_mgmt_blr", None),
    ("scrum_master", "Scrum master / agile coach", "13-1082", "21222", None, None),
    ("qa_manual", "QA tester (manual)", "15-1253", "22222", None, None),
    ("qa_automation", "QA automation engineer (SDET)", "15-1253", "21232", None, None),
    ("devops_sre", "DevOps / site reliability engineer", "15-1299", "21222", "cloud_hyd", "devops_cloud"),
    ("cloud_engineer", "Cloud engineer", "15-1299", "21222", "cloud_hyd", "devops_cloud"),
    ("solution_architect", "Solution / cloud architect", "15-1241", "21311", None, None),
    ("network_engineer", "Network engineer", "15-1244", "22220", "networking_hyd", None),
    ("dba", "Database administrator", "15-1242", "21223", "dba_hyd", None),
    ("security_engineer", "Cybersecurity engineer", "15-1212", "21220", "infosec_hyd", None),
    ("service_desk", "Service desk analyst (L1/L2)", "15-1232", "22221", "windows_hyd", None),
]
assert len(ROLES) == 25
ROLE_LABEL = {r[0]: r[1] for r in ROLES}

# Roles with no direct India or Mexico figure: (reference role, multiplier) -- stated in each row's derivation.
DERIVED_FROM = {
    "IN": {"bi_analyst": ("data_scientist", 0.75), "scrum_master": ("project_manager", 0.9), "qa_manual": ("app_dev", 0.7),
           "qa_automation": ("app_dev", 0.9), "solution_architect": ("cloud_engineer", 1.3)},
}

oews = off["us_oews"]["occupations"]
ecec = off["us_ecec"]["mgmt_prof"]
ca_occ = off["ca_jobbank"]["occupations"]
inr = anc["india_salaries"]["roles"]
mxs = anc["mexico_salaries"]["roles"]


def r0(x: float, nd: int = 0) -> float:
    v = round(x, nd)
    return int(v) if nd == 0 else v


# ------------------------------------------------------------------------------------------- base salaries (USD/yr)
def us_base(role: str) -> tuple[dict, str]:
    soc = next(r[2] for r in ROLES if r[0] == role)
    o = oews[soc]
    if role == "qa_manual":  # manual testing sits a band lower than the SOC as a whole
        vals = {"junior": o["p10"], "mid": o["p25"], "senior": o["median"], "lead": o["p75"]}
        how = f"BLS OEWS May 2025, SOC {soc} {o['title']}: junior p10, mid p25, senior median, lead p75 (manual testing sits a band below the occupation)"
    else:
        vals = {"junior": o["p25"], "mid": o["median"], "senior": o["p75"], "lead": o["p90"]}
        how = f"BLS OEWS May 2025, SOC {soc} {o['title']}: junior p25, mid median, senior p75, lead p90"
    return vals, how


def ca_base(role: str) -> tuple[dict, str]:
    noc = next(r[3] for r in ROLES if r[0] == role)
    o = ca_occ[noc]
    f = CA_HOURS_PER_YEAR / FX["CAD"]
    vals = {"junior": o["q1"] * f, "mid": o["median"] * f, "senior": o["q3"] * f, "lead": o["high"] * f}
    how = (f"Job Bank 2026 national wages, NOC {noc} {o['title']}: junior Q1, mid median, senior Q3, lead 'high' (CAD/hour) "
           f"x {CA_HOURS_PER_YEAR} h / {FX['CAD']} CAD per USD")
    return vals, how


def in_base(role: str) -> tuple[dict, str]:
    key = next(r[4] for r in ROLES if r[0] == role)
    if key is None:
        ref, m = DERIVED_FROM["IN"][role]
        vals, how = in_base(ref)
        return {k: v * m for k, v in vals.items()}, f"{m} x India {ROLE_LABEL[ref]} ({how})"
    j, mid, sen = inr[key]
    lakh = 100000 / FX["INR"]
    vals = {"junior": j * lakh, "mid": math.sqrt(j * mid) * lakh, "senior": mid * lakh, "lead": math.sqrt(mid * sen) * lakh}
    how = (f"Randstad India Salary Trends 2024-25, {key.replace('_', ' ')} (INR lakh CTC): junior = junior (0-5 y), "
           f"mid = geometric mean of junior and middle (6-14 y), senior = middle, lead = geometric mean of middle and senior (15+ y); "
           f"/ {FX['INR']} INR per USD")
    return vals, how


def mx_base(role: str, us: dict) -> tuple[dict, str]:
    key = next(r[5] for r in ROLES if r[0] == role)
    if key is not None:
        j, mid, sen = mxs[key]
        us_soc = oews[next(r[2] for r in ROLES if r[0] == role)]
        lead_ratio = us_soc["p90"] / us_soc["p75"]
        vals = {"junior": j * 12, "mid": mid * 12, "senior": sen * 12, "lead": sen * 12 * lead_ratio}
        how = (f"DevsData Mexico IT salaries Oct 2026 (Glassdoor-based), {key.replace('_', ' ')}: monthly USD x 12; "
               f"lead = senior x US p90/p75 ratio ({lead_ratio:.2f})")
        return vals, how
    ref_us, _ = us_base("app_dev")
    ref_mx, _ = mx_base("app_dev", ref_us)
    vals = {lv: ref_mx[lv] * us[lv] / ref_us[lv] for lv in LEVELS}
    how = "Mexico application developer salary (DevsData) x the US ratio of this role to application developer at the same level (BLS OEWS)"
    return vals, how


# ------------------------------------------------------------------------------------------- pay components
us_bonus = ecec["supplemental_pay"] / ecec["wages"]
us_emp = (ecec["insurance"] + ecec["retirement"] + ecec["legally_required"]) / ecec["wages"]
ca_emp = anc["employer_cost"]["CA"]["statutory_pct"] / 100 + (ecec["insurance"] - ecec["health_insurance"] + ecec["retirement"]) / ecec["wages"]
mx_emp = (anc["employer_cost"]["MX"]["low_pct"] + anc["employer_cost"]["MX"]["high_pct"]) / 200
in_emp = 0.15
BONUS = {"US": us_bonus, "CA": us_bonus, "MX": 0.0, "IN": 0.0}
EMPLOYER = {"US": us_emp, "CA": ca_emp, "MX": mx_emp, "IN": in_emp}
COMP_SRC = anc["employer_cost"]
COMP_NOTE = {
    "US_bonus": f"BLS ECEC June 2026, management/professional: supplemental pay {ecec['supplemental_pay']} / wages {ecec['wages']} $/h",
    "CA_bonus": "No Canadian public equivalent was read; the US ECEC ratio is used as a proxy",
    "US_emp": (f"BLS ECEC June 2026, management/professional: (insurance {ecec['insurance']} + retirement {ecec['retirement']} + "
               f"legally required {ecec['legally_required']}) / wages {ecec['wages']} $/h; paid leave is inside wages"),
    "CA_emp": (f"Statutory CPP, EI and EHT {COMP_SRC['CA']['statutory_pct']}% of gross (Deel) + private insurance excluding health and "
               f"retirement from US ECEC ((insurance {ecec['insurance']} - health {ecec['health_insurance']} + retirement {ecec['retirement']}) / {ecec['wages']}); "
               "public health care replaces most US health premiums"),
    "MX_emp": "Midpoint of the 30% to 40% employer burden on gross salary (IMSS, INFONAVIT, SAR, state payroll tax, aguinaldo, vacation premium); bonus is inside this figure",
    "IN_emp": "Within the 13% to 22% true cost above CTC (Patron Accounting): Randstad CTC already includes employer PF and gratuity, so 15% covers insurance, statutory extras and overheads",
}

rows: list[dict] = []


def add(row: dict) -> None:
    row.setdefault("facets", {})
    row.setdefault("method", "published")
    row.setdefault("derivation", None)
    rows.append(row)


# ------------------------------------------------------------------------------------------- base snapshot, recategorised
for b in base["benchmarks"]:
    b = dict(b)
    cid, cat = b["id"], b["category"]
    facets: dict = {}
    if cat == "compute":
        cat = "compute_cloud"
    elif cat == "storage":
        cat = "storage_cloud"
    elif cat == "labor":
        if cid.startswith("gsa-"):
            cat, facets = "labor_contingent", {"country": "US", "delivery": "onsite"}
        else:
            cat, facets = "labor_fte", {"country": "US", "component": "base"}
    elif cat == "offshore":
        if "salary" in cid or "gcc" in cid:
            cat, facets = "labor_fte", {"country": "IN"}
        else:
            lv = next((lv for lv in ("junior", "mid", "senior", "lead") if f"-{lv}" in cid), None)
            cat, facets = "labor_contingent", {"country": "IN", "delivery": "offshore", "role": "app_dev"}
            if lv:
                facets["level"] = lv
    b["category"] = cat
    b["facets"] = facets
    b["method"] = "derived" if "derived" in b["name"].lower() or "midpoint" in b["name"].lower() else "published"
    b["derivation"] = (b.get("note") or "Derived as described in the name") if b["method"] == "derived" else None
    add(b)

# ------------------------------------------------------------------------------------------- pay components per country
for c in COUNTRIES:
    src = COMP_SRC[c]["source"]
    if BONUS[c] > 0:
        add({
            "id": f"fte-{c.lower()}-bonus-pct", "category": "labor_fte",
            "name": f"{COUNTRY_NAME[c]} IT employees: bonus and supplemental pay, % of base",
            "value": r0(BONUS[c] * 100, 1), "unit": "% of base", "region": c,
            "source": {"title": off["us_ecec"]["source"]["title"], "url": off["us_ecec"]["source"]["url"]},
            "asOf": "2026-06-30", "confidence": "H" if c == "US" else "L",
            "facets": {"country": c, "component": "bonus"}, "method": "derived", "derivation": COMP_NOTE[f"{c}_bonus"],
        })
    add({
        "id": f"fte-{c.lower()}-employer-cost-pct", "category": "labor_fte",
        "name": f"{COUNTRY_NAME[c]} IT employees: employer cost (benefits, insurance, payroll taxes), % of pay",
        "value": r0(EMPLOYER[c] * 100, 1), "unit": "% of base + bonus", "region": c,
        "source": src, "asOf": COMP_SRC[c]["asOf"], "confidence": COMP_SRC[c]["confidence"],
        "facets": {"country": c, "component": "employer_cost"}, "method": "derived", "derivation": COMP_NOTE[f"{c}_emp"],
    })
add({
    "id": "fte-productive-hours-per-year", "category": "labor_fte", "name": "Productive hours per FTE per year (loaded hourly cost basis)",
    "value": HOURS, "unit": "hours/year", "region": "global",
    "source": {"title": off["us_ecec"]["source"]["title"], "url": off["us_ecec"]["source"]["url"]},
    "asOf": SNAPSHOT_DATE, "confidence": "M", "facets": {"component": "loaded"}, "method": "derived",
    "derivation": anc["productive_hours"]["note"],
})

# ------------------------------------------------------------------------------------------- FTE base + loaded, rate card
SRC_FOR = {
    "US": (off["us_oews"]["source"], "2025-05-31", "H"),
    "CA": (off["ca_jobbank"]["source"], "2026-11-18", "H"),
    "MX": (anc["mexico_salaries"]["source"], anc["mexico_salaries"]["asOf"], "M"),
    "IN": (anc["india_salaries"]["source"], anc["india_salaries"]["asOf"], "M"),
}

loaded: dict = {c: {} for c in COUNTRIES}
for role, label, *_ in ROLES:
    us_vals, us_how = us_base(role)
    per_country = {"US": (us_vals, us_how), "CA": ca_base(role), "IN": in_base(role)}
    per_country["MX"] = mx_base(role, us_vals)
    for c in COUNTRIES:
        vals, how = per_country[c]
        src, as_of, conf = SRC_FOR[c]
        spec = next(r for r in ROLES if r[0] == role)
        direct = not ((c == "MX" and spec[5] is None) or (c == "IN" and spec[4] is None))
        conf_c = conf if direct else "L"
        for lv in LEVELS:
            v = vals[lv]
            pub = c == "US" and role != "qa_manual"
            add({
                "id": f"fte-{c.lower()}-{role.replace('_', '-')}-{lv}-base", "category": "labor_fte",
                "name": f"{COUNTRY_NAME[c]} {label}, {lv}: base salary",
                "value": r0(v), "unit": "USD/year", "region": c,
                "source": {"title": src["title"], "url": src["url"]}, "asOf": as_of, "confidence": conf_c,
                "facets": {"country": c, "role": role, "level": lv, "component": "base"},
                "method": "published" if pub else "derived", "derivation": None if pub else how,
            })
            full = v * (1 + BONUS[c]) * (1 + EMPLOYER[c])
            loaded[c][(role, lv)] = full
            add({
                "id": f"fte-{c.lower()}-{role.replace('_', '-')}-{lv}-loaded", "category": "labor_fte",
                "name": f"{COUNTRY_NAME[c]} {label}, {lv}: fully loaded annual cost",
                "value": r0(full), "unit": "USD/year", "region": c,
                "source": {"title": src["title"], "url": src["url"]}, "asOf": as_of, "confidence": "M" if conf_c == "H" else "L",
                "facets": {"country": c, "role": role, "level": lv, "component": "loaded"}, "method": "derived",
                "derivation": (f"base x (1 + bonus {BONUS[c]*100:.1f}%) x (1 + employer cost {EMPLOYER[c]*100:.1f}%); "
                               f"base: {how}")[:600],
            })

# Rate card: hourly bill rate = loaded hourly cost x a vendor markup per country and level, calibrated so the application
# developer at junior, mid and senior equals the midpoint of the published range for that level (lead uses the senior
# markup). Canada uses the US markups: no public Canadian rate card was read.
ra = anc["rate_anchors"]
ANCHOR_KEY = {"junior": "junior_developer", "mid": "mid_developer", "senior": "senior_developer", "lead": "senior_developer"}
markup: dict = {}
for c in ("US", "MX", "IN"):
    markup[c] = {}
    for lv in LEVELS:
        lo, hi = ra[ANCHOR_KEY[lv]][c]
        ref_lv = "senior" if lv == "lead" else lv
        markup[c][lv] = ((lo + hi) / 2) / (loaded[c][("app_dev", ref_lv)] / HOURS)
markup["CA"] = markup["US"]
for role, label, *_ in ROLES:
    for c in COUNTRIES:
        delivery = "onsite" if c in ("US", "CA") else "offshore"
        anchor_c = "US" if c == "CA" else c
        for lv in LEVELS:
            m = markup[c][lv]
            rate = loaded[c][(role, lv)] / HOURS * m
            lo, hi = ra[ANCHOR_KEY[lv]][anchor_c]
            add({
                "id": f"rate-{c.lower()}-{role.replace('_', '-')}-{lv}", "category": "labor_contingent",
                "name": f"{COUNTRY_NAME[c]} contractor {label}, {lv}: hourly bill rate ({delivery})",
                "value": r0(rate, 2), "unit": "USD/hour", "region": c,
                "source": {"title": ra["source"]["title"], "url": ra["source"]["url"]}, "asOf": ra["asOf"],
                "confidence": "M" if (c != "CA" and role == "app_dev" and lv != "lead") else "L",
                "facets": {"country": c, "role": role, "level": lv, "delivery": delivery}, "method": "derived",
                "derivation": (f"fully loaded cost {r0(loaded[c][(role, lv)])} USD/yr / {HOURS} h x vendor markup {m:.2f}; markup "
                               f"calibrated so a {('senior' if lv == 'lead' else lv)} application developer in {anchor_c} equals the "
                               f"midpoint of the published {lo}-{hi} USD/h range"),
            })

for e in extra["rows"]:
    add(dict(e))

ids = [r["id"] for r in rows]
assert len(ids) == len(set(ids)), "duplicate ids"
out = {
    "snapshotDate": SNAPSHOT_DATE,
    "note": (
        "Global market benchmark snapshot (TCO-01, built by build_market.py from sources/). Cloud price lists, BLS OEWS and ECEC, "
        "Job Bank wages, public salary reports, vendor list prices and surveys. Published values are as read; derived values "
        "(FTE loaded costs, the contingent rate card, conversions) carry method 'derived' and their derivation. Prices are list "
        "prices, not negotiated rates. Confidence: H official price list or statistics agency, M reputable publisher or secondary "
        "report of a primary source, L vendor blog, salary aggregator, dated survey or a derivation with a proxy. 'note' is "
        "documentation only and is not part of the MarketBenchmark contract."
    ),
    "benchmarks": rows,
}
(HERE / "market.json").write_text(json.dumps(out, indent=1, ensure_ascii=False) + "\n")
from collections import Counter
print(len(rows), dict(Counter(r["category"] for r in rows)))
print("markups", {c: {lv: round(v, 2) for lv, v in m.items()} for c, m in markup.items()})
