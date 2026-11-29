package com.khuoo.portfolio;

import com.jayway.jsonpath.JsonPath;
import jakarta.servlet.http.Cookie;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@ActiveProfiles("local")
@SpringBootTest(properties = "mapinboot.web.login.password=")
@AutoConfigureMockMvc
class MapInBootMissingPasswordSecurityIntegrationTests extends PostgresIntegrationTest {

    @Autowired
    private MockMvc mockMvc;

    @Test
    void loginFailsClosedWhenPasswordIsMissing() throws Exception {
        MvcResult authStatus = mockMvc.perform(get("/mapinboot/api/auth/status"))
                .andExpect(status().isOk())
                .andReturn();
        Cookie sessionCookie = authStatus.getResponse().getCookie("PORTFOLIO_SESSION");
        String csrfToken = JsonPath.read(authStatus.getResponse().getContentAsString(), "$.csrfToken");

        mockMvc.perform(post("/mapinboot/api/auth/login").cookie(sessionCookie)
                        .header("X-MapInBoot-CSRF", csrfToken)
                        .contentType("application/json")
                        .content("{\"password\":\"any-password\"}"))
                .andExpect(status().isServiceUnavailable());
        mockMvc.perform(get("/mapinboot/api/snapshot").cookie(sessionCookie))
                .andExpect(status().isServiceUnavailable());
    }
}
