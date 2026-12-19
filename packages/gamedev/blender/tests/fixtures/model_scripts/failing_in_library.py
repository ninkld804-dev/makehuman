import json

# The failure happens inside the standard library, outside the scripts' folder: the record names this line.
data = json.loads('{not json')
