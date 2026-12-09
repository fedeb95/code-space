package com.acme.api.dto;

import com.acme.core.model.Order;
import java.io.Serializable;

public record OrderDto(long id, String text) implements Serializable {
    public static OrderDto from(Order o) {
        return new OrderDto(o.getId(), o.describe());
    }
}
