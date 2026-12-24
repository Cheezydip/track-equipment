const path = require('path');

require('dotenv').config({
  path: [path.resolve(__dirname, '.env'), path.resolve(__dirname, '../.env')],
  quiet: true,
});
