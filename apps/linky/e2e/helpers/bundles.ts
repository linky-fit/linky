// Metro emits /_expo/static/js/web/index-<hash>.js and Evolu's /_expo/static/js/web/Db-<hash>.js.
export const MAIN_BUNDLE =
  /\/_expo\/static\/js\/web\/index-[^/]+\.js(?:\?.*)?$/;
export const EVOLU_WORKER_BUNDLE = /\/_expo\/static\/js\/web\/Db-[^/]+\.js$/;
