import os
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
os.environ.setdefault("GB_ADVISOR_PROCESS", "0")  # tests run the advisor in a thread

NOMINAL_RM = dict(api_d50=55.0, api_moisture=0.30, api_assay=99.8, api_bulk_density=0.34, mcc_moisture=4.5,
                  pvp_k_value=29.5)
NOMINAL_P1 = dict(binder_liquid=26.0, spray_rate=3.4, impeller_speed=140.0, wet_massing_time=5.0,
                  inlet_air_temp=66.0, airflow=950.0)
NOMINAL_P2 = dict(blend_time=6.5, blender_speed=12.0, compression_force=17.0, turret_speed=50.0)
GOLDEN_P1 = dict(binder_liquid=24.0, spray_rate=2.8, impeller_speed=160.0, wet_massing_time=4.0,
                 inlet_air_temp=62.0, airflow=1050.0)
GOLDEN_P2 = dict(blend_time=5.0, blender_speed=10.0, compression_force=15.5, turret_speed=42.0)
ENV = dict(ambient_rh=45.0, tooling_wear=0.3)


@pytest.fixture(scope="session")
def store():
    from app.services.store import Store

    return Store()
