import React from "react";
import ReactDOM from "react-dom/client";
import { Provider } from "jotai";
import { RouterProvider } from "react-router/dom";
import "./index.css";
import { router } from "./router";

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <Provider>
      <RouterProvider router={router} />
    </Provider>
  </React.StrictMode>,
);
