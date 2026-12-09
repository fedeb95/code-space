package com.acme.core.service;

import com.acme.core.model.Customer;
import com.acme.core.model.Order;

public interface OrderService {
    Order create(Customer customer);
    void pay(Order order);
}
