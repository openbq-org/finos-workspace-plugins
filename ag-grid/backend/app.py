from identity import identity
from server import create_app

app = create_app(identity())
