from identity import identity
from server import build_routes, create_app
from sessions import Sessions

app = create_app(identity(), build_routes(Sessions()))
