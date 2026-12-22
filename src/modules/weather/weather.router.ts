import { Elysia } from "elysia";
import { standardRateLimit } from "../../plugins/rateLimit";
import { getWeather } from "./weather.service";

export const weatherRouter = new Elysia({ prefix: "/api" })
  .use(standardRateLimit)
  .get("/clima", () => getWeather());
