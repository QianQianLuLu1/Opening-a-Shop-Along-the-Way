"""顺路开店服务端。"""

import os

# The deployment entry point selects the credential policy before importing the app.
PUBLIC_MODE = os.getenv("SHUNLU_PUBLIC") == "1"
