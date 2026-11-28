package com.khuoo.portfolio;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@ActiveProfiles("local")
@SpringBootTest(properties = "mapinboot.enabled=false")
@AutoConfigureMockMvc
class MapInBootDisabledSecurityIntegrationTests extends PostgresIntegrationTest {

    @Autowired
    private MockMvc mockMvc;

    @Test
    void sdkRoutesRemainDeniedWhenSdkIsDisabled() throws Exception {
        mockMvc.perform(get("/mapinboot/"))
                .andExpect(status().isUnauthorized());
        mockMvc.perform(get("/mapinboot/api/auth/status"))
                .andExpect(status().isUnauthorized());
        mockMvc.perform(get("/mapinboot/api/snapshot"))
                .andExpect(status().isUnauthorized());
        mockMvc.perform(get("/mapinboot/api/status"))
                .andExpect(status().isUnauthorized());
    }
}
