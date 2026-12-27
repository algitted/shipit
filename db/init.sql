-- Read the app's password from the mounted secret file
\set app_pw `cat /run/secrets/app_db_password`

CREATE TABLE releases (
  id         int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  service    text NOT NULL,
  version    text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Least privilege: read and add only
CREATE ROLE shipit_app LOGIN PASSWORD :'app_pw';
GRANT SELECT, INSERT ON releases TO shipit_app;
